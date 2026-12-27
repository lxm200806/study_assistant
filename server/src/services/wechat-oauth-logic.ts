export type WechatOAuthMode = 'web' | 'oa'
export type WechatOAuthPurpose = 'login' | 'bind'

export interface WechatOAuthStatePayload {
  mode: WechatOAuthMode
  purpose: WechatOAuthPurpose
  /** 仅 bind 流程使用：绑定成功后回跳的 App 内路径 */
  redirect?: string
}

export interface WechatLoginTicketPayload {
  source: WechatOAuthMode
  openid: string
  unionid: string | null
  /** 微信授权返回的昵称/头像（snsapi_userinfo 或网站应用登录时可用） */
  nickname?: string | null
  avatarUrl?: string | null
}

export interface WechatBindTicketPayload {
  /** 旧 ticket 可能没有 source，默认按公众号 oa 处理。 */
  source?: 'oa' | 'web'
  openid: string
  unionid: string | null
  nickname?: string | null
  avatarUrl?: string | null
}

export const WECHAT_LOGIN_PAGE_PATH = '/pages/login/login'
export const WECHAT_BIND_FALLBACK_PATH = '/pages/membership/membership'

export function isWechatBrowserUserAgent(userAgent: string | null | undefined): boolean {
  return /MicroMessenger/i.test(String(userAgent ?? ''))
}

/** 显式传入 web/oa 时以传入为准；否则按 UA 判断（微信内置浏览器走公众号授权，其余走扫码）。 */
export function resolveWechatOAuthMode(
  requested: string | null | undefined,
  userAgent?: string | null
): WechatOAuthMode {
  const value = String(requested ?? '').trim().toLowerCase()
  if (value === 'web' || value === 'oa') return value
  return isWechatBrowserUserAgent(userAgent) ? 'oa' : 'web'
}

/** 仅允许 App 内相对页面路径，防止开放重定向。 */
export function sanitizeInAppRedirect(raw: unknown, fallback = WECHAT_BIND_FALLBACK_PATH): string {
  const value = String(raw ?? '').trim()
  if (!value.startsWith('/pages/') || value.length > 300) return fallback
  if (value.startsWith('//') || /[\\#\r\n]/.test(value) || value.includes('..')) return fallback
  return value
}

function encodeQueryValue(value: string): string {
  return encodeURIComponent(value)
}

/** 把参数拼到页面路径上（保留原有 query）。 */
export function appendPathParams(
  pagePath: string,
  params: Record<string, string | null | undefined>
): string {
  const [pathname, ...rest] = pagePath.split('?')
  const parts: string[] = []
  const query = rest.join('?')
  if (query.length > 0) parts.push(query)
  for (const key of Object.keys(params)) {
    const value = params[key]
    if (value == null || value.length === 0) continue
    parts.push(`${encodeQueryValue(key)}=${encodeQueryValue(value)}`)
  }
  return parts.length > 0 ? `${pathname}?${parts.join('&')}` : pathname
}

/** 拼接 hash 路由回跳地址：`${appBase}/#/pages/...?...`。 */
export function buildHashRedirectUrl(
  appBase: string,
  pagePath: string,
  params: Record<string, string | null | undefined> = {}
): string {
  const base = String(appBase || '').replace(/\/+$/, '')
  const normalized = pagePath.startsWith('/') ? pagePath : `/${pagePath}`
  return `${base}/#${appendPathParams(normalized, params)}`
}

export function buildWechatCallbackUri(appBase: string): string {
  return `${String(appBase || '').replace(/\/+$/, '')}/api/auth/wechat/callback`
}

/** 配置了公网 H5 基址时优先使用，否则从当前请求推导（便于本地调试）。 */
export function normalizeAppBase(configured: string | null | undefined, requestOrigin: string): string {
  const value = String(configured ?? '').trim()
  return (value.length > 0 ? value : String(requestOrigin ?? '')).replace(/\/+$/, '')
}

/**
 * 微信 OAuth 授权页地址：PC 为开放平台网站应用扫码，微信内为公众号网页授权。
 * 登录默认静默 snsapi_base（仅拿 openid）；绑定微信时传 scope: 'userinfo' 以获取 UnionID/昵称头像。
 */
export function buildWechatAuthorizeUrl(args: {
  mode: WechatOAuthMode
  appid: string
  redirectUri: string
  state: string
  scope?: 'base' | 'userinfo'
}): string {
  const appid = encodeURIComponent(args.appid)
  const redirect = encodeURIComponent(args.redirectUri)
  const state = encodeURIComponent(args.state)
  if (args.mode === 'web') {
    return `https://open.weixin.qq.com/connect/qrconnect?appid=${appid}&redirect_uri=${redirect}&response_type=code&scope=snsapi_login&state=${state}#wechat_redirect`
  }
  const scope = args.scope === 'userinfo' ? 'snsapi_userinfo' : 'snsapi_base'
  return `https://open.weixin.qq.com/connect/oauth2/authorize?appid=${appid}&redirect_uri=${redirect}&response_type=code&scope=${scope}&state=${state}#wechat_redirect`
}

export function oauthStateKey(state: string): string {
  return `wechat:oauth:state:${state}`
}

export function oauthTicketKey(ticket: string): string {
  return `wechat:login:ticket:${ticket}`
}

export function oauthBindTicketKey(ticket: string): string {
  return `wechat:bind:ticket:${ticket}`
}

export function wechatLoginRedirect(
  appBase: string,
  params: { ticket?: string; error?: string }
): string {
  if (params.ticket != null && params.ticket.length > 0) {
    return buildHashRedirectUrl(appBase, WECHAT_LOGIN_PAGE_PATH, { wechatTicket: params.ticket })
  }
  return buildHashRedirectUrl(appBase, WECHAT_LOGIN_PAGE_PATH, {
    wechatError: params.error || '微信登录失败'
  })
}

export function wechatBindRedirect(
  appBase: string,
  redirect: string,
  params: { ticket?: string; error?: string }
): string {
  const page = sanitizeInAppRedirect(redirect)
  if (params.ticket != null && params.ticket.length > 0) {
    return buildHashRedirectUrl(appBase, page, { wechatBindTicket: params.ticket })
  }
  return buildHashRedirectUrl(appBase, page, {
    wechatBindError: params.error || '微信授权失败'
  })
}
