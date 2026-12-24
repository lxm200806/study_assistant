/**
 * 微信内置浏览器适配：UA 判断与 JSAPI 支付桥（getBrandWCPayRequest）。
 * 仅 H5 生效；非 H5 环境下 isWechatBrowser 返回 false、payWithWechatJsapi 返回 'fail'。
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
