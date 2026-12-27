import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isWechatBrowser,
  isWechatBrowserUserAgent,
  payWithWechatJsapi,
  payWithWechatMiniProgram,
  type WechatJsapiPayParams
} from '@/platform/wechat'
import {
  isWechatOpenIdRequiredError,
  pickWechatPayChannel,
  wechatAuthErrorMessage
} from '@/utils/wechat-pay'
import { parseWechatLoginQuery, shouldAutoWechatLogin } from '@/utils/wechat-auth'

const payParams: WechatJsapiPayParams = {
  appId: 'wx-app',
  timeStamp: '1700000000',
  nonceStr: 'nonce-1',
  package: 'prepay_id=prepay-1',
  signType: 'RSA',
  paySign: 'sign-1'
}

function setBridge(invoke: (api: string, params: Record<string, unknown>, cb: (res: { err_msg?: string }) => void) => void) {
  ;(window as unknown as { WeixinJSBridge?: unknown }).WeixinJSBridge = { invoke }
}

function clearBridge() {
  delete (window as unknown as { WeixinJSBridge?: unknown }).WeixinJSBridge
}

afterEach(() => {
  clearBridge()
  vi.unstubAllGlobals()
})

describe('platform wechat helpers', () => {
  it('detects WeChat browser user agent', () => {
    expect(isWechatBrowserUserAgent('Mozilla/5.0 MicroMessenger/8.0.47')).toBe(true)
    expect(isWechatBrowserUserAgent('Mozilla/5.0 Chrome/120')).toBe(false)
    expect(isWechatBrowserUserAgent(undefined)).toBe(false)

    const original = navigator.userAgent
    try {
      Object.defineProperty(navigator, 'userAgent', {
        value: 'Mozilla/5.0 MicroMessenger/8.0',
        configurable: true
      })
      expect(isWechatBrowser()).toBe(true)
      Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 Chrome/120', configurable: true })
      expect(isWechatBrowser()).toBe(false)
    } finally {
      Object.defineProperty(navigator, 'userAgent', { value: original, configurable: true })
    }
  })

  it('invokes WeixinJSBridge JSAPI payment and maps ok/cancel/fail', async () => {
    const invoke = vi.fn(
      (_api: string, _params: Record<string, unknown>, cb: (res: { err_msg?: string }) => void) => {
        cb({ err_msg: 'get_brand_wcpay_request:ok' })
      }
    )
    setBridge(invoke)
    await expect(payWithWechatJsapi(payParams)).resolves.toBe('ok')
    expect(invoke).toHaveBeenCalledWith(
      'getBrandWCPayRequest',
      {
        appId: 'wx-app',
        timeStamp: '1700000000',
        nonceStr: 'nonce-1',
        package: 'prepay_id=prepay-1',
        signType: 'RSA',
        paySign: 'sign-1'
      },
      expect.any(Function)
    )

    setBridge((_api, _params, cb) => cb({ err_msg: 'get_brand_wcpay_request:cancel' }))
    await expect(payWithWechatJsapi(payParams)).resolves.toBe('cancel')

    setBridge((_api, _params, cb) => cb({ err_msg: 'get_brand_wcpay_request:fail' }))
    await expect(payWithWechatJsapi(payParams)).resolves.toBe('fail')
  })

  it('waits for WeixinJSBridgeReady and times out when the bridge never appears', async () => {
    clearBridge()
    const pending = payWithWechatJsapi(payParams, { timeoutMs: 1000 })
    setBridge((_api, _params, cb) => cb({ err_msg: 'get_brand_wcpay_request:ok' }))
    document.dispatchEvent(new Event('WeixinJSBridgeReady'))
    await expect(pending).resolves.toBe('ok')

    clearBridge()
    await expect(payWithWechatJsapi(payParams, { timeoutMs: 5 })).resolves.toBe('fail')
  })

  it('invokes uni.requestPayment in a mini-program and maps ok/cancel/fail', async () => {
    const requestPayment = vi.fn(
      (options: { success?: () => void }) => {
        options.success?.()
      }
    )
    vi.stubGlobal('uni', { requestPayment })
    await expect(payWithWechatMiniProgram(payParams)).resolves.toBe('ok')
    expect(requestPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'wxpay',
        timeStamp: '1700000000',
        nonceStr: 'nonce-1',
        package: 'prepay_id=prepay-1',
        signType: 'RSA',
        paySign: 'sign-1'
      })
    )

    vi.stubGlobal('uni', {
      requestPayment: (options: { fail?: (res: { errCode?: number; errMsg?: string }) => void }) =>
        options.fail?.({ errCode: 700601, errMsg: 'requestPayment:fail cancel' })
    })
    await expect(payWithWechatMiniProgram(payParams)).resolves.toBe('cancel')

    vi.stubGlobal('uni', {
      requestPayment: (options: { fail?: (res: { errCode?: number; errMsg?: string }) => void }) =>
        options.fail?.({ errCode: 1, errMsg: 'requestPayment:fail' })
    })
    await expect(payWithWechatMiniProgram(payParams)).resolves.toBe('fail')

    vi.stubGlobal('uni', {})
    await expect(payWithWechatMiniProgram(payParams)).resolves.toBe('fail')
  })
})

describe('wechat pay helpers', () => {
  it('picks the payment channel from browser environment', () => {
    expect(pickWechatPayChannel({ isWechat: true, isNarrow: true })).toBe('jsapi')
    expect(pickWechatPayChannel({ isWechat: true, isNarrow: false })).toBe('jsapi')
    expect(pickWechatPayChannel({ isWechat: false, isNarrow: true })).toBe('h5')
    expect(pickWechatPayChannel({ isWechat: false, isNarrow: false })).toBe('native')
    expect(pickWechatPayChannel({ isWechat: false, isNarrow: true, isMiniProgram: true })).toBe(
      'miniprogram'
    )
  })

  it('detects the WECHAT_OPENID_REQUIRED error', () => {
    expect(isWechatOpenIdRequiredError({ code: 'WECHAT_OPENID_REQUIRED' })).toBe(true)
    expect(isWechatOpenIdRequiredError(new Error('WECHAT_OPENID_REQUIRED'))).toBe(true)
    expect(isWechatOpenIdRequiredError(new Error('other'))).toBe(false)
    expect(isWechatOpenIdRequiredError(null)).toBe(false)
  })
})

describe('wechat auth query parsing', () => {
  it('parses ticket and error params', () => {
    expect(parseWechatLoginQuery(null)).toEqual({ ticket: '', error: '' })
    expect(parseWechatLoginQuery({ wechatTicket: ' t1 ' })).toEqual({ ticket: 't1', error: '' })
    expect(parseWechatLoginQuery({ wechatError: '%E5%B7%B2%E5%8F%96%E6%B6%88' })).toEqual({
      ticket: '',
      error: '已取消'
    })
  })

  it('auto triggers WeChat login only for oa=1 inside WeChat browser', () => {
    expect(shouldAutoWechatLogin({ oa: '1' }, { isWechatBrowser: true })).toBe(true)
    expect(shouldAutoWechatLogin({ oa: ' true ' }, { isWechatBrowser: true })).toBe(true)
    expect(shouldAutoWechatLogin({ oa: '1' }, { isWechatBrowser: false })).toBe(false)
    expect(shouldAutoWechatLogin({ oa: '0' }, { isWechatBrowser: true })).toBe(false)
    expect(shouldAutoWechatLogin({ oa: 1 }, { isWechatBrowser: true })).toBe(false)
    expect(shouldAutoWechatLogin(null, { isWechatBrowser: true })).toBe(false)
    expect(shouldAutoWechatLogin({}, { isWechatBrowser: true })).toBe(false)
  })

  it('maps known oauth error codes to friendly messages', () => {
    expect(wechatAuthErrorMessage('WECHAT_OPENID_TAKEN')).toBe('该微信已绑定其他账号')
    expect(wechatAuthErrorMessage('state_invalid')).toBe('微信授权已过期，请重试')
    expect(wechatAuthErrorMessage('not_configured')).toBe('微信授权暂不可用，请稍后重试')
    expect(wechatAuthErrorMessage('')).toBe('微信授权失败，请重试')
    expect(wechatAuthErrorMessage('已取消微信授权')).toBe('已取消微信授权')
  })
})
