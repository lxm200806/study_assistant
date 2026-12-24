import { describe, expect, it } from 'vitest'
import {
  appendPathParams,
  buildHashRedirectUrl,
  buildWechatAuthorizeUrl,
  buildWechatCallbackUri,
  isWechatBrowserUserAgent,
  normalizeAppBase,
  oauthBindTicketKey,
  oauthStateKey,
  oauthTicketKey,
  resolveWechatOAuthMode,
  sanitizeInAppRedirect,
  wechatBindRedirect,
  wechatLoginRedirect
} from './wechat-oauth-logic'

describe('wechat oauth logic', () => {
  it('detects WeChat browser UA and resolves mode', () => {
    expect(isWechatBrowserUserAgent('Mozilla/5.0 MicroMessenger/8.0.47')).toBe(true)
    expect(isWechatBrowserUserAgent('Mozilla/5.0 Chrome/120')).toBe(false)
    expect(isWechatBrowserUserAgent(null)).toBe(false)

    expect(resolveWechatOAuthMode(undefined, 'MicroMessenger/8.0')).toBe('oa')
    expect(resolveWechatOAuthMode(undefined, 'Chrome')).toBe('web')
    expect(resolveWechatOAuthMode('web', 'MicroMessenger/8.0')).toBe('web')
    expect(resolveWechatOAuthMode('oa', 'Chrome')).toBe('oa')
  })

  it('sanitizes in-app redirects against open redirects', () => {
    expect(sanitizeInAppRedirect('/pages/membership/membership')).toBe(
      '/pages/membership/membership'
    )
    expect(sanitizeInAppRedirect('/pages/mine/class-capacity?id=abc')).toBe(
      '/pages/mine/class-capacity?id=abc'
    )
    expect(sanitizeInAppRedirect('https://evil.example/pages/login/login')).toBe(
      '/pages/membership/membership'
    )
    expect(sanitizeInAppRedirect('//evil.example/pages')).toBe('/pages/membership/membership')
    expect(sanitizeInAppRedirect('/pages/../secret')).toBe('/pages/membership/membership')
    expect(sanitizeInAppRedirect('/pages/login/login#frag')).toBe('/pages/membership/membership')
    expect(sanitizeInAppRedirect('')).toBe('/pages/membership/membership')
  })

  it('builds hash redirect urls and appends path params', () => {
    expect(appendPathParams('/pages/login/login', { wechatTicket: 't 1' })).toBe(
      '/pages/login/login?wechatTicket=t%201'
    )
    expect(
      appendPathParams('/pages/mine/class-capacity?id=abc', { wechatBind: '1' })
    ).toBe('/pages/mine/class-capacity?id=abc&wechatBind=1')
    expect(appendPathParams('/pages/login/login', {})).toBe('/pages/login/login')

    expect(buildHashRedirectUrl('https://app.example/', '/pages/login/login', { a: '1' })).toBe(
      'https://app.example/#/pages/login/login?a=1'
    )
    expect(buildWechatCallbackUri('https://app.example/')).toBe(
      'https://app.example/api/auth/wechat/callback'
    )
    expect(normalizeAppBase(' https://app.example/ ', 'http://localhost:3005')).toBe(
      'https://app.example'
    )
    expect(normalizeAppBase('', 'http://localhost:3005/')).toBe('http://localhost:3005')
  })

  it('builds authorize urls for website app and official account', () => {
    const redirectUri = 'https://app.example/api/auth/wechat/callback'
    const webUrl = buildWechatAuthorizeUrl({
      mode: 'web',
      appid: 'wx-web',
      redirectUri,
      state: 's1'
    })
    expect(webUrl).toBe(
      'https://open.weixin.qq.com/connect/qrconnect?appid=wx-web&redirect_uri=https%3A%2F%2Fapp.example%2Fapi%2Fauth%2Fwechat%2Fcallback&response_type=code&scope=snsapi_login&state=s1#wechat_redirect'
    )
    const oaUrl = buildWechatAuthorizeUrl({
      mode: 'oa',
      appid: 'wx-oa',
      redirectUri,
      state: 's2'
    })
    expect(oaUrl).toBe(
      'https://open.weixin.qq.com/connect/oauth2/authorize?appid=wx-oa&redirect_uri=https%3A%2F%2Fapp.example%2Fapi%2Fauth%2Fwechat%2Fcallback&response_type=code&scope=snsapi_base&state=s2#wechat_redirect'
    )
  })

  it('builds login and bind redirect urls', () => {
    expect(wechatLoginRedirect('https://app.example', { ticket: 'tk' })).toBe(
      'https://app.example/#/pages/login/login?wechatTicket=tk'
    )
    expect(wechatLoginRedirect('https://app.example', { error: '已取消授权' })).toBe(
      'https://app.example/#/pages/login/login?wechatError=%E5%B7%B2%E5%8F%96%E6%B6%88%E6%8E%88%E6%9D%83'
    )
    expect(
      wechatBindRedirect('https://app.example', '/pages/mine/class-capacity?id=1', {
        ticket: 'bt'
      })
    ).toBe('https://app.example/#/pages/mine/class-capacity?id=1&wechatBindTicket=bt')
    expect(
      wechatBindRedirect('https://app.example', '/pages/membership/membership', {
        error: '该微信已绑定其他账号'
      })
    ).toContain('wechatBindError=')
  })

  it('uses distinct KV key prefixes', () => {
    expect(oauthStateKey('s')).toBe('wechat:oauth:state:s')
    expect(oauthTicketKey('t')).toBe('wechat:login:ticket:t')
    expect(oauthBindTicketKey('b')).toBe('wechat:bind:ticket:b')
  })
})
