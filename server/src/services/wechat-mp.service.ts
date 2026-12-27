import { isProduction } from '../config/env'
import { normalizeMainlandPhone } from './sms-code'

/**
 * 小程序服务端能力：
 * - getuserphonenumber：手机号快速验证组件返回的 code 换真实手机号
 * - client_credential access_token 进程内缓存（提前 5 分钟过期）
 */

const WECHAT_TOKEN_URL = 'https://api.weixin.qq.com/cgi-bin/token'
const WECHAT_PHONE_URL = 'https://api.weixin.qq.com/wxa/business/getuserphonenumber'

interface CachedAccessToken {
  appid: string
  token: string
  expiresAt: number
}

let tokenCache: CachedAccessToken | null = null

export function clearWechatMpTokenCache(): void {
  tokenCache = null
}

function mpConfig(): { appid: string; secret: string } {
  const appid = process.env.WECHAT_MP_APPID?.trim() || 'wx1168f8eb7a664106'
  const secret = process.env.WECHAT_MP_SECRET?.trim() || ''
  return { appid, secret }
}

async function getMpAccessToken(appid: string, secret: string, forceRefresh = false): Promise<string> {
  if (!forceRefresh && tokenCache && tokenCache.appid === appid && tokenCache.expiresAt > Date.now()) {
    return tokenCache.token
  }
  const url = new URL(WECHAT_TOKEN_URL)
  url.searchParams.set('grant_type', 'client_credential')
  url.searchParams.set('appid', appid)
  url.searchParams.set('secret', secret)
  const response = await fetch(url)
  const body = (await response.json().catch(() => null)) as {
    access_token?: string
    expires_in?: number
    errcode?: number
    errmsg?: string
  } | null
  if (!response.ok || !body?.access_token) {
    throw new Error(body?.errmsg || '获取微信服务凭证失败')
  }
  const ttlSeconds = Math.max(60, (Number(body.expires_in) || 7200) - 300)
  tokenCache = {
    appid,
    token: body.access_token,
    expiresAt: Date.now() + ttlSeconds * 1000
  }
  return body.access_token
}

interface PhoneApiResult {
  errcode?: number
  errmsg?: string
  phone_info?: {
    phoneNumber?: string
    purePhoneNumber?: string
    countryCode?: string
  }
}

async function requestPhoneByCode(accessToken: string, code: string): Promise<PhoneApiResult> {
  const response = await fetch(
    `${WECHAT_PHONE_URL}?access_token=${encodeURIComponent(accessToken)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code })
    }
  )
  const body = (await response.json().catch(() => null)) as PhoneApiResult | null
  if (!response.ok || body == null) {
    throw new Error('微信手机号获取失败，请重试')
  }
  return body
}

/**
 * 用小程序 <button open-type="getPhoneNumber"> 返回的 code 换手机号。
 * 只在服务端调用；code 5 分钟有效且只能消费一次。
 */
export async function exchangeWechatPhoneCode(codeInput: string): Promise<string> {
  const code = String(codeInput || '').trim()
  if (code.length === 0) throw new Error('缺少手机号授权凭证')
  const { appid, secret } = mpConfig()
  if (secret.length === 0) {
    if (!isProduction() && process.env.WECHAT_LOGIN_STUB === 'true') {
      const match = /^phone:(1[3-9]\d{9})$/.exec(code)
      if (match) return match[1]
    }
    throw new Error('微信手机号授权未配置')
  }

  let token = await getMpAccessToken(appid, secret)
  let body = await requestPhoneByCode(token, code)
  // access_token 过期（40001 / 42001）时刷新后重试一次
  if (body.errcode === 40001 || body.errcode === 42001) {
    clearWechatMpTokenCache()
    token = await getMpAccessToken(appid, secret, true)
    body = await requestPhoneByCode(token, code)
  }
  if (body.errcode && body.errcode !== 0) {
    if (body.errcode === 40029 || body.errcode === 40163) {
      throw new Error('手机号授权已过期，请重试')
    }
    throw new Error(body.errmsg || '微信手机号获取失败，请重试')
  }
  const rawPhone = body.phone_info?.purePhoneNumber || body.phone_info?.phoneNumber || ''
  const phone = normalizeMainlandPhone(rawPhone)
  if (!phone) throw new Error('微信返回的手机号格式不支持')
  return phone
}
