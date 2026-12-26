/**
 * 微信支付适配：H5 微信内置浏览器走 JSAPI 支付桥（getBrandWCPayRequest），
 * 微信小程序走 uni.requestPayment。非对应环境返回 'fail'。
 */

export interface WechatJsapiPayParams {
  appId: string
  timeStamp: string
  nonceStr: string
  package: string
  signType: 'RSA'
  paySign: string
}

export type WechatJsapiPayOutcome = 'ok' | 'cancel' | 'fail'

export function isWechatBrowserUserAgent(userAgent: string | null | undefined): boolean {
  return /MicroMessenger/i.test(String(userAgent ?? ''))
}

export function isWechatBrowser(): boolean {
  if (typeof navigator === 'undefined') return false
  return isWechatBrowserUserAgent(navigator.userAgent)
}

interface WeixinJSBridgeLike {
  invoke: (
    api: string,
    params: Record<string, unknown>,
    callback: (res: { err_msg?: string }) => void
  ) => void
}

interface WeixinWindow {
  WeixinJSBridge?: WeixinJSBridgeLike
}

function getBridge(): WeixinJSBridgeLike | null {
  if (typeof window === 'undefined') return null
  const bridge = (window as unknown as WeixinWindow).WeixinJSBridge
  return bridge != null && typeof bridge.invoke === 'function' ? bridge : null
}

function waitForBridge(timeoutMs: number): Promise<WeixinJSBridgeLike | null> {
  const existing = getBridge()
  if (existing != null) return Promise.resolve(existing)
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null)
  }
  return new Promise(resolve => {
    let settled = false
    const finish = (bridge: WeixinJSBridgeLike | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('WeixinJSBridgeReady', onReady)
      }
      resolve(bridge)
    }
    const onReady = (): void => finish(getBridge())
    const timer = setTimeout(() => finish(getBridge()), timeoutMs)
    document.addEventListener('WeixinJSBridgeReady', onReady)
  })
}

/** 在微信内置浏览器中调起公众号 JSAPI 支付；返回 ok / cancel / fail。 */
export async function payWithWechatJsapi(
  params: WechatJsapiPayParams,
  options: { timeoutMs?: number } = {}
): Promise<WechatJsapiPayOutcome> {
  const bridge = await waitForBridge(options.timeoutMs ?? 5000)
  if (bridge == null) return 'fail'
  return new Promise(resolve => {
    try {
      bridge.invoke(
        'getBrandWCPayRequest',
        {
          appId: params.appId,
          timeStamp: params.timeStamp,
          nonceStr: params.nonceStr,
          package: params.package,
          signType: params.signType,
          paySign: params.paySign
        },
        res => {
          const message = String(res?.err_msg || '')
          if (message === 'get_brand_wcpay_request:ok') resolve('ok')
          else if (message === 'get_brand_wcpay_request:cancel') resolve('cancel')
          else resolve('fail')
        }
      )
    } catch (_) {
      resolve('fail')
    }
  })
}

interface UniRequestPaymentFail {
  errMsg?: string
  errCode?: number
}

interface UniRequestPaymentOptions {
  provider?: string
  orderInfo?: string
  timeStamp?: string
  nonceStr?: string
  package?: string
  signType?: string
  paySign?: string
  success?: () => void
  fail?: (res: UniRequestPaymentFail) => void
}

function getUniRequestPayment(): ((options: UniRequestPaymentOptions) => void) | null {
  if (typeof uni === 'undefined') return null
  const fn = (uni as unknown as { requestPayment?: unknown }).requestPayment
  return typeof fn === 'function' ? (fn as (options: UniRequestPaymentOptions) => void) : null
}

/** 在微信小程序内调起微信支付（uni.requestPayment → wx.requestPayment）；返回 ok / cancel / fail。 */
export async function payWithWechatMiniProgram(
  params: WechatJsapiPayParams
): Promise<WechatJsapiPayOutcome> {
  const requestPayment = getUniRequestPayment()
  if (requestPayment == null) return 'fail'
  const payload = {
    timeStamp: params.timeStamp,
    nonceStr: params.nonceStr,
    package: params.package,
    signType: params.signType,
    paySign: params.paySign
  }
  return new Promise(resolve => {
    try {
      requestPayment({
        provider: 'wxpay',
        orderInfo: JSON.stringify(payload),
        ...payload,
        success: () => resolve('ok'),
        fail: res => {
          const message = String(res?.errMsg || '')
          if (res?.errCode === 700601 || res?.errCode === -2 || /cancel/i.test(message)) {
            resolve('cancel')
          } else {
            resolve('fail')
          }
        }
      })
    } catch (_) {
      resolve('fail')
    }
  })
}
