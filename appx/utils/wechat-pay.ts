import { isWechatBrowser } from '@/platform/wechat'
import { removeHashQueryParams } from '@/platform/window'
import { authAPI } from '@/services/auth'
import type { WechatPayChannel } from '@/services/billing'
import { showErrorDialog } from '@/utils/feedback'
import { bindingConflictFromError, wechatAuthErrorMessage } from '@/utils/wechat-auth'

export { wechatAuthErrorMessage }

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch (_) {
    return value
  }
}

/** 纯函数：小程序 → miniprogram；微信内置浏览器 → jsapi；否则窄屏 H5 → h5；否则 native。 */
export function pickWechatPayChannel(args: {
  isWechat: boolean
  isNarrow: boolean
  isMiniProgram?: boolean
}): WechatPayChannel {
  if (args.isMiniProgram === true) return 'miniprogram'
  if (args.isWechat) return 'jsapi'
  return args.isNarrow ? 'h5' : 'native'
}

/** 当前设备应使用的微信支付渠道（H5 / 小程序）。 */
export function chooseWechatPayChannel(isNarrow: boolean): WechatPayChannel {
  return pickWechatPayChannel({ isWechat: isWechatBrowser(), isNarrow })
}

/** 服务端返回缺少公众号 openid 时，前端需引导用户在微信内补授权。 */
export function isWechatOpenIdRequiredError(error: unknown): boolean {
  if (error == null || typeof error !== 'object') return false
  const { code, message } = error as { code?: unknown; message?: unknown }
  if (typeof code === 'string' && code === 'WECHAT_OPENID_REQUIRED') return true
  return typeof message === 'string' && message.includes('WECHAT_OPENID_REQUIRED')
}

/**
 * 处理 OAuth 绑定回跳参数：
 * - wechatBindTicket：用当前登录态调用 POST /auth/wechat/bind 绑定公众号 openid；
 * - wechatBindError：提示错误；
 * - 处理完从地址栏移除参数，避免刷新重复提交。
 */
export async function handleWechatBindQuery(
  query: Record<string, unknown> | null | undefined
): Promise<void> {
  if (query == null) return
  const ticket =
    typeof query.wechatBindTicket === 'string' ? query.wechatBindTicket.trim() : ''
  const rawError =
    typeof query.wechatBindError === 'string' ? query.wechatBindError.trim() : ''
  if (ticket.length === 0 && rawError.length === 0) return
  removeHashQueryParams(['wechatBindTicket', 'wechatBindError'])
  if (rawError.length > 0) {
    showErrorDialog(wechatAuthErrorMessage(safeDecode(rawError)), '微信授权失败')
    return
  }
  try {
    await authAPI.wechatBind(ticket)
    uni.showToast({ title: '微信授权成功，请重新点击购买', icon: 'none' })
  } catch (error) {
    if (bindingConflictFromError(error) != null) {
      uni.showModal({
        title: '微信已绑定其他账号',
        content: '该微信已经绑定另一个账号，请前往「账号与绑定」合并账号，统一后再继续操作。',
        confirmText: '去处理',
        success: modal => {
          if (modal.confirm) uni.navigateTo({ url: '/pages/mine/bindings' })
        }
      })
      return
    }
    const message =
      error != null && typeof error === 'object' && 'message' in error
        ? String((error as { message: unknown }).message)
        : '微信授权失败'
    showErrorDialog(wechatAuthErrorMessage(message), '微信授权失败')
  }
}
