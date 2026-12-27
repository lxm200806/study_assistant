import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearWechatMpTokenCache, exchangeWechatPhoneCode } from './wechat-mp.service'

function jsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 500,
    json: async () => body
  } as unknown as Response
}

beforeEach(() => {
  vi.clearAllMocks()
  clearWechatMpTokenCache()
  vi.unstubAllEnvs()
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('WECHAT_MP_APPID', 'wx-mp')
  vi.stubEnv('WECHAT_MP_SECRET', 'mp-secret')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  clearWechatMpTokenCache()
})

describe('exchangeWechatPhoneCode', () => {
  it('gets access_token then exchanges phone code for pure phone number', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('/cgi-bin/token')) {
        return jsonResponse({ access_token: 'token-1', expires_in: 7200 })
      }
      return jsonResponse({
        errcode: 0,
        phone_info: {
          phoneNumber: '+8613800138000',
          purePhoneNumber: '13800138000',
          countryCode: '86'
        }
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const phone = await exchangeWechatPhoneCode('phone-code-1')

    expect(phone).toBe('13800138000')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const tokenUrl = String((fetchMock.mock.calls[0] as unknown[])[0])
    expect(tokenUrl).toContain('appid=wx-mp')
    expect(tokenUrl).toContain('secret=mp-secret')
    const phoneUrl = String((fetchMock.mock.calls[1] as unknown[])[0])
    expect(phoneUrl).toContain('access_token=token-1')
    const init = (fetchMock.mock.calls[1] as unknown[])[1] as { body: string }
    expect(JSON.parse(init.body)).toEqual({ code: 'phone-code-1' })
  })

  it('reuses cached access_token on the next call', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('/cgi-bin/token')) {
        return jsonResponse({ access_token: 'token-1', expires_in: 7200 })
      }
      return jsonResponse({ errcode: 0, phone_info: { purePhoneNumber: '13900139000' } })
    })
    vi.stubGlobal('fetch', fetchMock)

    await exchangeWechatPhoneCode('code-1')
    await exchangeWechatPhoneCode('code-2')

    const tokenCalls = fetchMock.mock.calls.filter(args =>
      String(args[0]).includes('/cgi-bin/token')
    )
    expect(tokenCalls).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('refreshes access_token once when WeChat says it is expired', async () => {
    let tokenIndex = 0
    let phoneIndex = 0
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('/cgi-bin/token')) {
        tokenIndex += 1
        return jsonResponse({ access_token: `token-${tokenIndex}`, expires_in: 7200 })
      }
      phoneIndex += 1
      if (phoneIndex === 1) return jsonResponse({ errcode: 40001, errmsg: 'invalid credential' })
      return jsonResponse({ errcode: 0, phone_info: { purePhoneNumber: '13700137000' } })
    })
    vi.stubGlobal('fetch', fetchMock)

    const phone = await exchangeWechatPhoneCode('code-1')

    expect(phone).toBe('13700137000')
    expect(tokenIndex).toBe(2)
    expect(phoneIndex).toBe(2)
  })

  it('maps invalid/expired code errors to a user facing message', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('/cgi-bin/token')) {
        return jsonResponse({ access_token: 'token-1', expires_in: 7200 })
      }
      return jsonResponse({ errcode: 40029, errmsg: 'invalid code' })
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(exchangeWechatPhoneCode('bad-code')).rejects.toThrow('手机号授权已过期，请重试')
  })

  it('rejects unsupported phone format and missing config', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('/cgi-bin/token')) {
          return jsonResponse({ access_token: 'token-1', expires_in: 7200 })
        }
        return jsonResponse({ errcode: 0, phone_info: { purePhoneNumber: '12345' } })
      })
    )
    await expect(exchangeWechatPhoneCode('code')).rejects.toThrow('微信返回的手机号格式不支持')

    vi.stubEnv('WECHAT_MP_SECRET', '')
    await expect(exchangeWechatPhoneCode('code')).rejects.toThrow('微信手机号授权未配置')
  })

  it('supports deterministic stub phone code in non-production test stub mode', async () => {
    vi.stubEnv('WECHAT_MP_SECRET', '')
    vi.stubEnv('WECHAT_LOGIN_STUB', 'true')
    expect(await exchangeWechatPhoneCode('phone:13600136000')).toBe('13600136000')
    await expect(exchangeWechatPhoneCode('other')).rejects.toThrow('微信手机号授权未配置')
  })
})
