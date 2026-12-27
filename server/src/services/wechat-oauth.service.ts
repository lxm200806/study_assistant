import { randomBytes } from 'node:crypto'
import { loginWithWechatIdentity } from './auth.service'
import { bindWechatIdentity, type BindWechatResult } from './account-binding.service'
import type { SessionContext } from './auth-session.service'
import { kvSet, kvTake } from './kv.service'
import {
  buildWechatAuthorizeUrl,
  buildWechatCallbackUri,
  normalizeAppBase,
  oauthBindTicketKey,
  oauthStateKey,
  oauthTicketKey,
  resolveWechatOAuthMode,
  sanitizeInAppRedirect,
  wechatBindRedirect,
  wechatLoginRedirect,
  WECHAT_BIND_FALLBACK_PATH,
  type WechatBindTicketPayload,
  type WechatLoginTicketPayload,
  type WechatOAuthMode,
  type WechatOAuthStatePayload
} from './wechat-oauth-logic'

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000
const OAUTH_TICKET_TTL_MS = 2 * 60 * 1000
const WECHAT_OAUTH_TOKEN_URL = 'https://api.weixin.qq.com/sns/oauth2/access_token'
const WECHAT_USERINFO_URL = 'https://api.weixin.qq.com/sns/userinfo'

function envValue(...keys: string[]): string {
  for (const key of keys) {
    const value = process.env[key]?.trim()
    if (value) return value
  }
  return ''
}

export interface WechatOAuthAppConfig {
  appid: string
  secret: string
}

/**
 * 网页微信登录配置：
 * - web：开放平台网站应用（PC 扫码）；
 * - oa：公众号网页授权（微信内）+ JSAPI 支付，appid 缺省回退 WECHAT_PAY_APPID（需与商户号绑定）。
 */
export function getWechatOAuthConfig(mode: WechatOAuthMode): WechatOAuthAppConfig | null {
  if (mode === 'web') {
    const appid = envValue('WECHAT_WEB_APPID')
    const secret = envValue('WECHAT_WEB_SECRET')
    return appid && secret ? { appid, secret } : null
  }
  const appid = envValue('WECHAT_OA_APPID', 'WECHAT_PAY_APPID')
  const secret = envValue('WECHAT_OA_SECRET')
  return appid && secret ? { appid, secret } : null
}

export function isWechatOAuthConfigured(mode: WechatOAuthMode): boolean {
  return getWechatOAuthConfig(mode) != null
}

function appBaseFor(requestOrigin: string): string {
  return normalizeAppBase(envValue('WECHAT_OAUTH_APP_URL'), requestOrigin)
}

function missingConfigMessage(mode: WechatOAuthMode): string {
  return mode === 'web' ? '微信扫码登录未配置' : '微信内登录未配置'
}

/** 生成网页微信登录授权地址；state 存 KV（10 分钟，一次性消费）。 */
export async function createWechatLoginUrl(args: {
  mode?: string | null
  userAgent?: string | null
  requestOrigin: string
}): Promise<{ url: string; mode: WechatOAuthMode }> {
  const mode = resolveWechatOAuthMode(args.mode, args.userAgent)
  const config = getWechatOAuthConfig(mode)
  if (!config) throw new Error(missingConfigMessage(mode))
  const appBase = appBaseFor(args.requestOrigin)
  const state = randomBytes(16).toString('hex')
  const payload: WechatOAuthStatePayload = { mode, purpose: 'login' }
  await kvSet(oauthStateKey(state), payload, OAUTH_STATE_TTL_MS)
  const url = buildWechatAuthorizeUrl({
    mode,
    appid: config.appid,
    redirectUri: buildWechatCallbackUri(appBase),
    state
  })
  return { url, mode }
}

/**
 * 已登录账号绑定微信：
 * - 微信内：公众号网页授权 userinfo（拿 openid + unionid + 昵称头像；JSAPI 支付补 openid 也走这里）
 * - 电脑浏览器：开放平台网站应用扫码 snsapi_login
 */
export async function createWechatBindUrl(args: {
  redirect?: string | null
  mode?: string | null
  userAgent?: string | null
  requestOrigin: string
}): Promise<{ url: string; mode: WechatOAuthMode }> {
  const mode = resolveWechatOAuthMode(args.mode, args.userAgent)
  const config = getWechatOAuthConfig(mode)
  if (!config) throw new Error(missingConfigMessage(mode))
  const appBase = appBaseFor(args.requestOrigin)
  const state = randomBytes(16).toString('hex')
  const payload: WechatOAuthStatePayload = {
    mode,
    purpose: 'bind',
    redirect: sanitizeInAppRedirect(args.redirect)
  }
  await kvSet(oauthStateKey(state), payload, OAUTH_STATE_TTL_MS)
  const url = buildWechatAuthorizeUrl({
    mode,
    appid: config.appid,
    redirectUri: buildWechatCallbackUri(appBase),
    state,
    scope: mode === 'oa' ? 'userinfo' : undefined
  })
  return { url, mode }
}

async function exchangeCodeForIdentity(
  mode: WechatOAuthMode,
  code: string
): Promise<{ openid: string; unionid: string | null; accessToken: string; scope: string }> {
  const config = getWechatOAuthConfig(mode)
  if (!config) throw new Error(missingConfigMessage(mode))
  const url =
    `${WECHAT_OAUTH_TOKEN_URL}?appid=${encodeURIComponent(config.appid)}` +
    `&secret=${encodeURIComponent(config.secret)}` +
    `&code=${encodeURIComponent(code)}` +
    '&grant_type=authorization_code'
  const response = await fetch(url)
  if (!response.ok) throw new Error('微信授权失败')
  const body = (await response.json()) as {
    openid?: string
    unionid?: string
    access_token?: string
    scope?: string
    errcode?: number
    errmsg?: string
  }
  if (body.errcode || !body.openid) throw new Error(body.errmsg || '微信授权失败')
  return {
    openid: body.openid,
    unionid: typeof body.unionid === 'string' && body.unionid.length > 0 ? body.unionid : null,
    accessToken: typeof body.access_token === 'string' ? body.access_token : '',
    scope: typeof body.scope === 'string' ? body.scope : ''
  }
}

/**
 * 拉取微信昵称/头像（尽力而为，失败不影响登录）：
 * 网站应用 snsapi_login 可直接读取；公众号只有 snsapi_userinfo 授权才有权限。
 */
async function fetchWechatProfile(
  mode: WechatOAuthMode,
  identity: { openid: string; accessToken: string; scope: string }
): Promise<{ nickname: string | null; avatarUrl: string | null }> {
  const allowed =
    mode === 'web' || /(^|,)\s*snsapi_userinfo(\s*,|$)/.test(identity.scope)
  if (!allowed || identity.accessToken.length === 0) {
    return { nickname: null, avatarUrl: null }
  }
  try {
    const url =
      `${WECHAT_USERINFO_URL}?access_token=${encodeURIComponent(identity.accessToken)}` +
      `&openid=${encodeURIComponent(identity.openid)}&lang=zh_CN`
    const response = await fetch(url)
    if (!response.ok) return { nickname: null, avatarUrl: null }
    const body = (await response.json()) as {
      nickname?: string
      headimgurl?: string
      errcode?: number
    }
    if (body.errcode || typeof body.nickname !== 'string' || body.nickname.trim().length === 0) {
      return { nickname: null, avatarUrl: null }
    }
    return {
      nickname: body.nickname.trim(),
      avatarUrl:
        typeof body.headimgurl === 'string' && body.headimgurl.trim().length > 0
          ? body.headimgurl.trim()
          : null
    }
  } catch {
    return { nickname: null, avatarUrl: null }
  }
}

/**
 * 处理微信 OAuth 回调：校验并消费 state → code 换 openid →
 * 登录流程发一次性 ticket（不在回调里建账号）；绑定流程发一次性 bind ticket。
 */
export async function handleWechatOAuthCallback(args: {
  code?: string | null
  state?: string | null
  error?: string | null
  requestOrigin: string
}): Promise<{ redirectUrl: string }> {
  const appBase = appBaseFor(args.requestOrigin)
  const rawState = String(args.state ?? '').trim()
  const payload =
    rawState.length > 0 ? await kvTake<WechatOAuthStatePayload>(oauthStateKey(rawState)) : null
  const bindTarget =
    payload?.purpose === 'bind' ? sanitizeInAppRedirect(payload.redirect) : null
  const fail = (message: string) => ({
    redirectUrl:
      bindTarget != null
        ? wechatBindRedirect(appBase, bindTarget, { error: message })
        : wechatLoginRedirect(appBase, { error: message })
  })
  if (!payload) return fail('微信授权已过期，请重试')
  if (String(args.error ?? '').trim().length > 0) return fail('已取消微信授权')
  const code = String(args.code ?? '').trim()
  if (code.length === 0) return fail('已取消微信授权')

  try {
    const identity = await exchangeCodeForIdentity(payload.mode, code)
    const ticket = randomBytes(24).toString('hex')
    if (payload.purpose === 'bind') {
      const profile = await fetchWechatProfile(payload.mode, identity)
      const ticketPayload: WechatBindTicketPayload = {
        source: payload.mode,
        openid: identity.openid,
        unionid: identity.unionid,
        ...(profile.nickname ? { nickname: profile.nickname } : {}),
        ...(profile.avatarUrl ? { avatarUrl: profile.avatarUrl } : {})
      }
      await kvSet(oauthBindTicketKey(ticket), ticketPayload, OAUTH_TICKET_TTL_MS)
      return {
        redirectUrl: wechatBindRedirect(appBase, bindTarget ?? WECHAT_BIND_FALLBACK_PATH, {
          ticket
        })
      }
    }

    const profile = await fetchWechatProfile(payload.mode, identity)
    const ticketPayload: WechatLoginTicketPayload = {
      source: payload.mode,
      openid: identity.openid,
      unionid: identity.unionid,
      ...(profile.nickname ? { nickname: profile.nickname } : {}),
      ...(profile.avatarUrl ? { avatarUrl: profile.avatarUrl } : {})
    }
    await kvSet(oauthTicketKey(ticket), ticketPayload, OAUTH_TICKET_TTL_MS)
    return { redirectUrl: wechatLoginRedirect(appBase, { ticket }) }
  } catch (error) {
    return fail((error as Error).message || '微信授权失败')
  }
}

/** 用一次性登录 ticket 兑换会话（与 /auth/wechat 返回结构一致）。 */
export async function exchangeWechatTicket(ticket: string, context?: SessionContext) {
  const value = String(ticket ?? '').trim()
  if (value.length === 0) throw new Error('登录凭证无效或已过期')
  const payload = await kvTake<WechatLoginTicketPayload>(oauthTicketKey(value))
  if (!payload?.openid) throw new Error('登录凭证无效或已过期')
  const identity: {
    source: 'oa' | 'web'
    openid: string
    unionid: string | null
    nickname?: string
    avatarUrl?: string
  } = {
    source: payload.source === 'oa' ? 'oa' : 'web',
    openid: payload.openid,
    unionid: payload.unionid
  }
  if (payload.nickname) identity.nickname = payload.nickname
  if (payload.avatarUrl) identity.avatarUrl = payload.avatarUrl
  return loginWithWechatIdentity(identity, context)
}

/** 已登录用户用一次性 bind ticket 绑定微信（公众号/网站应用，须在 Bearer 鉴权下调用）。 */
export async function bindWithWechatTicket(
  userId: string,
  ticket: string
): Promise<BindWechatResult> {
  const value = String(ticket ?? '').trim()
  if (value.length === 0) throw new Error('WECHAT_BIND_TICKET_INVALID')
  const payload = await kvTake<WechatBindTicketPayload>(oauthBindTicketKey(value))
  if (!payload?.openid) throw new Error('WECHAT_BIND_TICKET_INVALID')
  return bindWechatIdentity(userId, {
    source: payload.source === 'web' ? 'web' : 'oa',
    openid: payload.openid,
    unionid: payload.unionid,
    nickname: payload.nickname ?? null,
    avatarUrl: payload.avatarUrl ?? null
  })
}
