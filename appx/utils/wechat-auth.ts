export interface WechatLoginQuery {
  ticket: string
  error: string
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

export function wechatAuthErrorMessage(raw: string, fallback = '微信授权失败，请重试'): string {
  const message = raw.trim()
  if (!message) return fallback
  if (message === 'state_invalid' || message === 'WECHAT_BIND_TICKET_INVALID') {
    return '微信授权已过期，请重试'
  }
  if (message === 'denied') return '已取消微信授权'
  if (message === 'not_configured') return '微信授权暂未配置'
  if (message === 'WECHAT_OPENID_TAKEN') return '该微信已绑定其他账号'
  if (message === 'WECHAT_OA_ALREADY_BOUND') return '当前账号已绑定其他微信'
  if (message === 'oauth_failed') return fallback
  return message
}
