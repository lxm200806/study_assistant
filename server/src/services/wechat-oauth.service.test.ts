import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const kvMock = vi.hoisted(() => ({
  kvSet: vi.fn(),
  kvTake: vi.fn()
}))

const authMock = vi.hoisted(() => ({
  loginWithWechatIdentity: vi.fn()
}))

const bindingMock = vi.hoisted(() => ({
  bindWechatIdentity: vi.fn()
}))

vi.mock('./kv.service', () => kvMock)
vi.mock('./auth.service', () => authMock)
vi.mock('./account-binding.service', () => bindingMock)

import {
  bindWithWechatTicket,
  createWechatBindUrl,
  createWechatLoginUrl,
  exchangeWechatTicket,
  getWechatOAuthConfig,
  handleWechatOAuthCallback
} from './wechat-oauth.service'
import {
  oauthBindTicketKey,
  oauthStateKey,
  oauthTicketKey
} from './wechat-oauth-logic'

const APP_URL = 'https://app.example'

function stubOAuthEnv(extra: Record<string, string> = {}) {
  vi.stubEnv('WECHAT_WEB_APPID', 'wx-web')
  vi.stubEnv('WECHAT_WEB_SECRET', 'web-secret')
  vi.stubEnv('WECHAT_OA_APPID', 'wx-oa')
  vi.stubEnv('WECHAT_OA_SECRET', 'oa-secret')
  vi.stubEnv('WECHAT_OAUTH_APP_URL', APP_URL)
  for (const [key, value] of Object.entries(extra)) vi.stubEnv(key, value)
}

function jsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 500,
    json: async () => body
  } as unknown as Response
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  vi.stubEnv('NODE_ENV', 'test')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('wechat oauth config', () => {
  it('reads web and oa configs and falls back to pay appid', () => {
    stubOAuthEnv()
    expect(getWechatOAuthConfig('web')).toEqual({ appid: 'wx-web', secret: 'web-secret' })
    expect(getWechatOAuthConfig('oa')).toEqual({ appid: 'wx-oa', secret: 'oa-secret' })

    vi.stubEnv('WECHAT_OA_APPID', '')
    vi.stubEnv('WECHAT_PAY_APPID', 'wx-pay')
    expect(getWechatOAuthConfig('oa')).toEqual({ appid: 'wx-pay', secret: 'oa-secret' })

    vi.stubEnv('WECHAT_WEB_SECRET', '')
    expect(getWechatOAuthConfig('web')).toBeNull()
  })
})

describe('wechat login url', () => {
  it('creates a website app qrconnect url and stores one-time state', async () => {
    stubOAuthEnv()
    const result = await createWechatLoginUrl({
      mode: 'web',
      requestOrigin: 'http://localhost:3005'
    })
    expect(result.mode).toBe('web')
    expect(result.url).toContain('https://open.weixin.qq.com/connect/qrconnect?appid=wx-web')
    expect(result.url).toContain(
      `redirect_uri=${encodeURIComponent(`${APP_URL}/api/auth/wechat/callback`)}`
    )
    expect(result.url).toContain('scope=snsapi_login')
    expect(result.url).toMatch(/#wechat_redirect$/)
    expect(kvMock.kvSet).toHaveBeenCalledTimes(1)
    const [key, payload, ttl] = kvMock.kvSet.mock.calls[0]
    expect(key).toMatch(/^wechat:oauth:state:/)
    expect(payload).toEqual({ mode: 'web', purpose: 'login' })
    expect(ttl).toBeGreaterThan(0)
  })

  it('infers oa mode from the WeChat browser user agent', async () => {
    stubOAuthEnv()
    const result = await createWechatLoginUrl({
      userAgent: 'Mozilla/5.0 MicroMessenger/8.0',
      requestOrigin: 'http://localhost:3005'
    })
    expect(result.mode).toBe('oa')
    expect(result.url).toContain('https://open.weixin.qq.com/connect/oauth2/authorize?appid=wx-oa')
    expect(result.url).toContain('scope=snsapi_base')
  })

  it('reports a clear error when the mode is not configured', async () => {
    vi.stubEnv('WECHAT_WEB_APPID', '')
    await expect(
      createWechatLoginUrl({ mode: 'web', requestOrigin: 'http://localhost:3005' })
    ).rejects.toThrow('微信扫码登录未配置')
  })

  it('creates a bind url that stores the sanitized redirect (OA userinfo for unionid)', async () => {
    stubOAuthEnv()
    const result = await createWechatBindUrl({
      redirect: '/pages/mine/class-capacity?id=1',
      userAgent: 'Mozilla/5.0 MicroMessenger/8.0',
      requestOrigin: 'http://localhost:3005'
    })
    expect(result.mode).toBe('oa')
    expect(result.url).toContain('scope=snsapi_userinfo')
    const [, payload, ttl] = kvMock.kvSet.mock.calls[0]
    expect(payload).toEqual({
      mode: 'oa',
      purpose: 'bind',
      redirect: '/pages/mine/class-capacity?id=1'
    })
    expect(ttl).toBeGreaterThan(0)
  })

  it('creates a website app bind url on non-WeChat browsers', async () => {
    stubOAuthEnv()
    const result = await createWechatBindUrl({
      redirect: '/pages/mine/bindings',
      userAgent: 'Mozilla/5.0 Chrome/120',
      requestOrigin: 'http://localhost:3005'
    })
    expect(result.mode).toBe('web')
    expect(result.url).toContain('https://open.weixin.qq.com/connect/qrconnect?appid=wx-web')
    expect(result.url).toContain('scope=snsapi_login')
  })
})

describe('wechat oauth callback', () => {
  it('exchanges code, stores a login ticket and redirects to the login page', async () => {
    stubOAuthEnv()
    kvMock.kvTake.mockResolvedValue({ mode: 'web', purpose: 'login' })
    const fetchMock = vi.fn(async () =>
      jsonResponse({ openid: 'openid-1', unionid: 'union-1', access_token: 'token' })
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await handleWechatOAuthCallback({
      code: 'code-1',
      state: 'state-1',
      requestOrigin: 'http://localhost:3005'
    })

    expect(kvMock.kvTake).toHaveBeenCalledWith(oauthStateKey('state-1'))
    const fetchUrl = String((fetchMock.mock.calls[0] as unknown[])[0])
    expect(fetchUrl).toContain('appid=wx-web')
    expect(fetchUrl).toContain('secret=web-secret')
    expect(fetchUrl).toContain('code=code-1')
    expect(fetchUrl).toContain('grant_type=authorization_code')
    const [ticketKey, ticketPayload] = kvMock.kvSet.mock.calls[0]
    expect(ticketKey).toMatch(/^wechat:login:ticket:/)
    expect(ticketPayload).toEqual({ source: 'web', openid: 'openid-1', unionid: 'union-1' })
    expect(result.redirectUrl).toContain(
      `${APP_URL}/#/pages/login/login?wechatTicket=${String(ticketKey).split(':').pop()}`
    )
  })

  it('fetches and stores WeChat nickname/avatar for website app login', async () => {
    stubOAuthEnv()
    kvMock.kvTake.mockResolvedValue({ mode: 'web', purpose: 'login' })
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('/sns/oauth2/access_token')) {
        return jsonResponse({
          openid: 'web-openid',
          unionid: 'union-1',
          access_token: 'user-token',
          scope: 'snsapi_login'
        })
      }
      return jsonResponse({
        openid: 'web-openid',
        nickname: '微信小明',
        headimgurl: 'https://img.example/a.png'
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await handleWechatOAuthCallback({
      code: 'code-1',
      state: 'state-1',
      requestOrigin: 'http://localhost:3005'
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const userInfoUrl = String((fetchMock.mock.calls[1] as unknown[])[0])
    expect(userInfoUrl).toContain('/sns/userinfo')
    expect(userInfoUrl).toContain('access_token=user-token')
    expect(userInfoUrl).toContain('openid=web-openid')
    const [, ticketPayload] = kvMock.kvSet.mock.calls[0]
    expect(ticketPayload).toMatchObject({
      source: 'web',
      openid: 'web-openid',
      unionid: 'union-1',
      nickname: '微信小明',
      avatarUrl: 'https://img.example/a.png'
    })
    expect(result.redirectUrl).toContain('wechatTicket=')
  })

  it('does not read userinfo for OA silent authorization', async () => {
    stubOAuthEnv()
    kvMock.kvTake.mockResolvedValue({ mode: 'oa', purpose: 'login' })
    const fetchMock = vi.fn(async () =>
      jsonResponse({ openid: 'oa-openid', unionid: null, access_token: 'token', scope: 'snsapi_base' })
    )
    vi.stubGlobal('fetch', fetchMock)

    await handleWechatOAuthCallback({
      code: 'code-1',
      state: 'state-1',
      requestOrigin: 'http://localhost:3005'
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [, ticketPayload] = kvMock.kvSet.mock.calls[0]
    expect(ticketPayload).toEqual({ source: 'oa', openid: 'oa-openid', unionid: null })
  })

  it('redirects with an error when state is missing or expired', async () => {
    stubOAuthEnv()
    kvMock.kvTake.mockResolvedValue(null)
    const result = await handleWechatOAuthCallback({
      code: 'code-1',
      state: 'expired',
      requestOrigin: 'http://localhost:3005'
    })
    expect(result.redirectUrl).toContain(`${APP_URL}/#/pages/login/login?wechatError=`)
    expect(kvMock.kvSet).not.toHaveBeenCalled()
  })

  it('redirects with an error when the user cancels authorization', async () => {
    stubOAuthEnv()
    kvMock.kvTake.mockResolvedValue({ mode: 'oa', purpose: 'login' })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const result = await handleWechatOAuthCallback({
      error: 'access_denied',
      state: 'state-1',
      requestOrigin: 'http://localhost:3005'
    })
    expect(result.redirectUrl).toContain('wechatError=')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('stores a bind ticket (with source/profile) and redirects back to the app page', async () => {
    stubOAuthEnv()
    kvMock.kvTake.mockResolvedValue({
      mode: 'oa',
      purpose: 'bind',
      redirect: '/pages/mine/class-capacity?id=1'
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('/sns/oauth2/access_token')) {
          return jsonResponse({
            openid: 'oa-openid',
            unionid: 'union-1',
            access_token: 'user-token',
            scope: 'snsapi_userinfo'
          })
        }
        return jsonResponse({
          nickname: '微信小明',
          headimgurl: 'https://img.example/a.png'
        })
      })
    )

    const result = await handleWechatOAuthCallback({
      code: 'code-2',
      state: 'state-2',
      requestOrigin: 'http://localhost:3005'
    })

    const [ticketKey, ticketPayload] = kvMock.kvSet.mock.calls[0]
    expect(ticketKey).toMatch(/^wechat:bind:ticket:/)
    expect(ticketPayload).toEqual({
      source: 'oa',
      openid: 'oa-openid',
      unionid: 'union-1',
      nickname: '微信小明',
      avatarUrl: 'https://img.example/a.png'
    })
    const ticket = String(ticketKey).split(':').pop()
    expect(result.redirectUrl).toBe(
      `${APP_URL}/#/pages/mine/class-capacity?id=1&wechatBindTicket=${ticket}`
    )
  })

  it('redirects bind errors back to the app page', async () => {
    stubOAuthEnv()
    kvMock.kvTake.mockResolvedValue({
      mode: 'oa',
      purpose: 'bind',
      redirect: '/pages/membership/membership'
    })
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ errcode: 40029, errmsg: 'invalid code' })))

    const result = await handleWechatOAuthCallback({
      code: 'bad-code',
      state: 'state-3',
      requestOrigin: 'http://localhost:3005'
    })
    expect(result.redirectUrl).toContain(`${APP_URL}/#/pages/membership/membership?wechatBindError=`)
    expect(kvMock.kvSet).not.toHaveBeenCalled()
  })
})

describe('wechat ticket exchange', () => {
  it('exchanges a login ticket for a session via the identity resolver', async () => {
    kvMock.kvTake.mockResolvedValue({ source: 'oa', openid: 'openid-1', unionid: 'union-1' })
    authMock.loginWithWechatIdentity.mockResolvedValue({
      accessToken: 'a',
      refreshToken: 'r',
      user: { id: 'u1' }
    })
    const context = { userAgent: 'ua', ip: '1.2.3.4' }
    const result = await exchangeWechatTicket('ticket-1', context)

    expect(kvMock.kvTake).toHaveBeenCalledWith(oauthTicketKey('ticket-1'))
    expect(authMock.loginWithWechatIdentity).toHaveBeenCalledWith(
      { source: 'oa', openid: 'openid-1', unionid: 'union-1' },
      context
    )
    expect(result).toMatchObject({ accessToken: 'a', refreshToken: 'r' })
  })

  it('passes stored WeChat profile to the identity resolver', async () => {
    kvMock.kvTake.mockResolvedValue({
      source: 'web',
      openid: 'openid-1',
      unionid: 'union-1',
      nickname: '小明',
      avatarUrl: 'https://img.example/a.png'
    })
    authMock.loginWithWechatIdentity.mockResolvedValue({
      accessToken: 'a',
      refreshToken: 'r',
      user: { id: 'u1' }
    })
    const context = { userAgent: 'ua', ip: '1.2.3.4' }
    await exchangeWechatTicket('ticket-1', context)

    expect(authMock.loginWithWechatIdentity).toHaveBeenCalledWith(
      {
        source: 'web',
        openid: 'openid-1',
        unionid: 'union-1',
        nickname: '小明',
        avatarUrl: 'https://img.example/a.png'
      },
      context
    )
  })

  it('rejects an invalid or already consumed login ticket', async () => {
    kvMock.kvTake.mockResolvedValue(null)
    await expect(exchangeWechatTicket('bad-ticket')).rejects.toThrow('登录凭证无效或已过期')
    await expect(exchangeWechatTicket('')).rejects.toThrow('登录凭证无效或已过期')
  })
})

describe('wechat bind ticket', () => {
  it('delegates OA bind ticket to account-binding with source/profile', async () => {
    kvMock.kvTake.mockResolvedValue({
      source: 'oa',
      openid: 'oa-openid',
      unionid: 'union-1',
      nickname: '微信小明',
      avatarUrl: 'https://img.example/a.png'
    })
    bindingMock.bindWechatIdentity.mockResolvedValue({
      status: 'bound',
      bound: true,
      user: { id: 'u1' }
    })

    const result = await bindWithWechatTicket('u1', 'bind-ticket')

    expect(kvMock.kvTake).toHaveBeenCalledWith(oauthBindTicketKey('bind-ticket'))
    expect(bindingMock.bindWechatIdentity).toHaveBeenCalledWith('u1', {
      source: 'oa',
      openid: 'oa-openid',
      unionid: 'union-1',
      nickname: '微信小明',
      avatarUrl: 'https://img.example/a.png'
    })
    expect(result).toEqual({ status: 'bound', bound: true, user: { id: 'u1' } })
  })

  it('defaults legacy bind tickets without source to OA and web source to web', async () => {
    bindingMock.bindWechatIdentity.mockResolvedValue({
      status: 'bound',
      bound: true,
      user: { id: 'u1' }
    })
    kvMock.kvTake.mockResolvedValueOnce({ openid: 'legacy-openid', unionid: null })
    await bindWithWechatTicket('u1', 'legacy')
    expect(bindingMock.bindWechatIdentity).toHaveBeenLastCalledWith('u1', {
      source: 'oa',
      openid: 'legacy-openid',
      unionid: null,
      nickname: null,
      avatarUrl: null
    })

    kvMock.kvTake.mockResolvedValueOnce({
      source: 'web',
      openid: 'web-openid',
      unionid: 'union-2'
    })
    await bindWithWechatTicket('u1', 'web-ticket')
    expect(bindingMock.bindWechatIdentity).toHaveBeenLastCalledWith('u1', {
      source: 'web',
      openid: 'web-openid',
      unionid: 'union-2',
      nickname: null,
      avatarUrl: null
    })
  })

  it('passes through conflict result', async () => {
    kvMock.kvTake.mockResolvedValue({ source: 'oa', openid: 'oa-openid', unionid: 'union-1' })
    const conflict = { status: 'conflict', code: 'WECHAT_UNIONID_TAKEN', message: 'x', conflict: {} }
    bindingMock.bindWechatIdentity.mockResolvedValue(conflict)
    await expect(bindWithWechatTicket('u1', 'ticket')).resolves.toBe(conflict)
  })

  it('rejects invalid bind tickets', async () => {
    kvMock.kvTake.mockResolvedValue(null)
    await expect(bindWithWechatTicket('u1', 'bad')).rejects.toThrow('WECHAT_BIND_TICKET_INVALID')
    await expect(bindWithWechatTicket('u1', '')).rejects.toThrow('WECHAT_BIND_TICKET_INVALID')
  })
})
