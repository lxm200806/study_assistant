import type { BindingConflict } from '@/services/auth'

export interface WechatLoginQuery {
  ticket: string
  error: string
}

export interface WechatBindQuery {
  ticket: string
  error: string
}

/** 取错误对象里服务端返回的 binding conflict（账号绑定冲突选择凭证）。 */
export function bindingConflictFromError(error: unknown): BindingConflict | null {
  if (error == null || typeof error !== 'object') return null
  const conflict = (error as { conflict?: unknown }).conflict
  if (conflict == null || typeof conflict !== 'object') return null
  const item = conflict as Partial<BindingConflict>
  if (
    (item.field !== 'phone' && item.field !== 'wechat') ||
    typeof item.token !== 'string' ||
    item.current == null ||
    item.other == null
  ) {
    return null
  }
  return item as BindingConflict
}

/** 解析微信绑定回跳参数（wechatBindTicket / wechatBindError）。 */
export function parseWechatBindQuery(
  query: Record<string, unknown> | null | undefined
): WechatBindQuery {
  const ticket =
    query != null && typeof query.wechatBindTicket === 'string' ? query.wechatBindTicket.trim() : ''
  const rawError =
    query != null && typeof query.wechatBindError === 'string' ? query.wechatBindError.trim() : ''
  return { ticket, error: rawError.length > 0 ? safeDecode(rawError) : '' }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch (_) {
    return value
  }
}

/** 解析登录页收到的微信 OAuth 回跳参数（wechatTicket / wechatError）。 */
export function parseWechatLoginQuery(
  query: Record<string, unknown> | null | undefined
): WechatLoginQuery {
  const ticket =
    query != null && typeof query.wechatTicket === 'string' ? query.wechatTicket.trim() : ''
  const rawError =
    query != null && typeof query.wechatError === 'string' ? query.wechatError.trim() : ''
  return { ticket, error: rawError.length > 0 ? safeDecode(rawError) : '' }
}

/**
 * 公众号菜单进入网页版时带有 ?oa=1：微信内置浏览器打开登录页时自动发起一次
 * 微信授权登录，省去用户再点一次「微信登录」。每次页面加载只消费一次。
 */
export function shouldAutoWechatLogin(
  query: Record<string, unknown> | null | undefined,
  options: { isWechatBrowser: boolean }
): boolean {
  if (!options.isWechatBrowser || query == null) return false
  const raw = query.oa
  if (typeof raw !== 'string') return false
  const value = raw.trim().toLowerCase()
  return value === '1' || value === 'true'
}

export function wechatAuthErrorMessage(raw: string, fallback = '微信授权失败，请重试'): string {
  const message = raw.trim()
  if (!message) return fallback
  if (message === 'state_invalid' || message === 'WECHAT_BIND_TICKET_INVALID') {
    return '微信授权已过期，请重试'
  }
  if (message === 'denied') return '已取消微信授权'
  if (message === 'not_configured') return '微信授权暂不可用，请稍后重试'
  if (message === 'WECHAT_OPENID_TAKEN' || message === 'WECHAT_UNIONID_TAKEN') return '该微信已绑定其他账号'
  if (message === 'WECHAT_OA_ALREADY_BOUND' || message === 'WECHAT_ALREADY_BOUND') return '当前账号已绑定其他微信'
  if (message === 'oauth_failed') return fallback
  if (/^[A-Za-z0-9 _:.-]+$/.test(message)) return fallback
  return message
}
