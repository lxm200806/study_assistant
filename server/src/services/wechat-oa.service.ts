import { Prisma } from '@prisma/client'
import prisma from '../prisma/client'
import {
  buildWechatOaTextReply,
  parseWechatOaXml,
  resolveWechatOaAutoReply,
  subscribeScene,
  summarizeWechatOaContent,
  verifyWechatOaSignature,
  wechatOaDedupeKey,
  type WechatOaInboundMessage
} from './wechat-oa-logic'
import type { WechatOaMenu } from './wechat-oa-menu'

/**
 * 服务号（公众号）服务端能力：
 * - 消息与事件回调处理（关注欢迎语、菜单 click、来信自动回执）并落库
 * - 公众号 access_token（stable_token，进程内缓存，提前 5 分钟过期）
 * - 客服消息发送（48 小时内）与自定义菜单发布
 */

const WECHAT_STABLE_TOKEN_URL = 'https://api.weixin.qq.com/cgi-bin/stable_token'
const WECHAT_API_BASE = 'https://api.weixin.qq.com'

const TOKEN_EXPIRED_CODES = new Set([40001, 40014, 42001])

export class WechatOaError extends Error {
  code: string
  status: number

  constructor(message: string, code = 'WECHAT_OA_ERROR', status = 502) {
    super(message)
    this.name = 'WechatOaError'
    this.code = code
    this.status = status
  }
}

export interface WechatOaAppConfig {
  appid: string
  secret: string
}

/** 公众号开发者凭据，与网页授权 / JSAPI 支付共用同一套环境变量。 */
export function getWechatOaAppConfig(): WechatOaAppConfig | null {
  const appid = process.env.WECHAT_OA_APPID?.trim() || process.env.WECHAT_PAY_APPID?.trim() || ''
  const secret = process.env.WECHAT_OA_SECRET?.trim() || ''
  return appid && secret ? { appid, secret } : null
}

/** 服务器配置里的 Token（与公众号后台「基本配置 → 服务器配置」一致）。 */
export function getWechatOaWebhookToken(): string {
  return process.env.WECHAT_OA_TOKEN?.trim() || ''
}

interface CachedAccessToken {
  appid: string
  token: string
  expiresAt: number
}

let tokenCache: CachedAccessToken | null = null

export function clearWechatOaTokenCache(): void {
  tokenCache = null
}

/** 获取公众号 access_token；使用 stable_token 接口避免与其它工具互相顶掉令牌。 */
export async function getWechatOaAccessToken(forceRefresh = false): Promise<string> {
  const config = getWechatOaAppConfig()
  if (!config) {
    throw new WechatOaError(
      '公众号开发者凭据未配置（需要 WECHAT_OA_APPID / WECHAT_OA_SECRET）',
      'WECHAT_OA_NOT_CONFIGURED',
      503
    )
  }
  if (!forceRefresh && tokenCache && tokenCache.appid === config.appid && tokenCache.expiresAt > Date.now()) {
    return tokenCache.token
  }
  const response = await fetch(WECHAT_STABLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'client_credential',
      appid: config.appid,
      secret: config.secret,
      force_refresh: forceRefresh
    })
  })
  const body = (await response.json().catch(() => null)) as {
    access_token?: string
    expires_in?: number
    errcode?: number
    errmsg?: string
  } | null
  if (!response.ok || !body?.access_token) {
    throw new WechatOaError(
      body?.errmsg || '获取公众号接口凭证失败',
      body?.errcode ? `WECHAT_OA_TOKEN_${body.errcode}` : 'WECHAT_OA_TOKEN_FAILED',
      502
    )
  }
  const ttlSeconds = Math.max(60, (Number(body.expires_in) || 7200) - 300)
  tokenCache = {
    appid: config.appid,
    token: body.access_token,
    expiresAt: Date.now() + ttlSeconds * 1000
  }
  return body.access_token
}

async function callWechatOaApi(
  path: string,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const call = async (accessToken: string): Promise<Record<string, unknown>> => {
    const url = `${WECHAT_API_BASE}${path}?access_token=${encodeURIComponent(accessToken)}`
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null
    if (!body) {
      throw new WechatOaError('公众号接口返回异常', 'WECHAT_OA_BAD_RESPONSE', 502)
    }
    if (!response.ok && body.errcode == null) {
      throw new WechatOaError('公众号接口请求失败', `WECHAT_OA_HTTP_${response.status}`, 502)
    }
    return body
  }
  let body = await call(await getWechatOaAccessToken())
  if (TOKEN_EXPIRED_CODES.has(Number(body.errcode))) {
    clearWechatOaTokenCache()
    body = await call(await getWechatOaAccessToken(true))
  }
  return body
}

/** 通过客服消息接口给用户发文本；用户最后一次互动起 48 小时内有效。 */
export async function sendWechatOaCustomText(openid: string, content: string): Promise<void> {
  const body = await callWechatOaApi('/cgi-bin/message/custom/send', {
    touser: openid,
    msgtype: 'text',
    text: { content }
  })
  const errcode = Number(body.errcode || 0)
  if (errcode === 0) return
  if (errcode === 45015) {
    throw new WechatOaError(
      '已超过 48 小时可回复时间，请等用户再次留言后再回复',
      'WECHAT_OA_REPLY_WINDOW_EXPIRED',
      400
    )
  }
  if (errcode === 43004) {
    throw new WechatOaError('该用户已取消关注，无法发送消息', 'WECHAT_OA_USER_UNSUBSCRIBED', 400)
  }
  if (errcode === 40003) {
    throw new WechatOaError('用户 openid 无效', 'WECHAT_OA_INVALID_OPENID', 400)
  }
  throw new WechatOaError(String(body.errmsg || '客服消息发送失败'), `WECHAT_OA_API_${errcode}`, 502)
}

/** 发布自定义菜单（覆盖公众号当前菜单）。 */
export async function publishWechatOaMenu(menu: WechatOaMenu): Promise<void> {
  const body = await callWechatOaApi('/cgi-bin/menu/create', menu as unknown as Record<string, unknown>)
  const errcode = Number(body.errcode || 0)
  if (errcode !== 0) {
    throw new WechatOaError(String(body.errmsg || '菜单发布失败'), `WECHAT_OA_MENU_${errcode}`, 502)
  }
}

async function persistWechatOaInbound(message: WechatOaInboundMessage, now: Date): Promise<void> {
  const dedupeKey = wechatOaDedupeKey(message)
  const existing = await prisma.wechatOaMessage.findUnique({ where: { dedupeKey }, select: { id: true } })
  if (existing) return
  const summary = summarizeWechatOaContent(message)
  const event = message.msgType === 'event' ? message.event.toLowerCase() : ''
  if (event === 'subscribe') {
    const scene = subscribeScene(message.eventKey)
    await prisma.wechatOaFollower.upsert({
      where: { openid: message.fromUserName },
      create: { openid: message.fromUserName, subscribed: true, scene, subscribedAt: now },
      update: { subscribed: true, scene, subscribedAt: now, unsubscribedAt: null }
    })
  } else if (event === 'unsubscribe') {
    await prisma.wechatOaFollower.upsert({
      where: { openid: message.fromUserName },
      create: { openid: message.fromUserName, subscribed: false, unsubscribedAt: now },
      update: { subscribed: false, unsubscribedAt: now }
    })
  } else {
    await prisma.wechatOaFollower.upsert({
      where: { openid: message.fromUserName },
      create: { openid: message.fromUserName, subscribed: true, subscribedAt: now },
      update: { subscribed: true, unsubscribedAt: null }
    })
  }
  try {
    await prisma.wechatOaMessage.create({
      data: {
        openid: message.fromUserName,
        direction: 'in',
        msgType: summary.msgType,
        dedupeKey,
        event: message.msgType === 'event' ? message.event : '',
        eventKey: message.eventKey || '',
        content: summary.content,
        createdAt: now
      }
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return
    throw error
  }
}

/**
 * 处理微信推送的消息/事件，返回要写回的响应：
 * - 需要被动回复时返回回复 XML；
 * - 不需要回复（取消关注、未知事件等）时返回纯文本 "success"。
 */
export async function handleWechatOaWebhookMessage(input: {
  xml: string
  signature: string
  timestamp: string
  nonce: string
  now?: Date
}): Promise<string> {
  const token = getWechatOaWebhookToken()
  if (!token) {
    throw new WechatOaError('公众号回调未配置（需要 WECHAT_OA_TOKEN）', 'WECHAT_OA_WEBHOOK_NOT_CONFIGURED', 503)
  }
  if (
    !verifyWechatOaSignature({
      token,
      signature: input.signature,
      timestamp: input.timestamp,
      nonce: input.nonce
    })
  ) {
    throw new WechatOaError('签名校验失败', 'WECHAT_OA_SIGNATURE_INVALID', 403)
  }
  const message = parseWechatOaXml(input.xml)
  if (!message) {
    throw new WechatOaError('消息 XML 格式不正确', 'WECHAT_OA_BAD_XML', 400)
  }
  const replyText = resolveWechatOaAutoReply(message)
  const reply = replyText
    ? buildWechatOaTextReply({
        toUser: message.fromUserName,
        fromUser: message.toUserName,
        content: replyText
      })
    : 'success'
  try {
    await persistWechatOaInbound(message, input.now ?? new Date())
  } catch (error) {
    // 落库失败也先把自动回复发出去，避免微信超时重试导致用户收不到欢迎语
    console.error('[wechat-oa] failed to persist inbound message:', error)
  }
  return reply
}
