import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => ({
  wechatOaMessage: { findUnique: vi.fn(), create: vi.fn() },
  wechatOaFollower: { upsert: vi.fn() }
}))

vi.mock('../prisma/client', () => ({ default: prismaMock }))

import {
  clearWechatOaTokenCache,
  getWechatOaAccessToken,
  getWechatOaAppConfig,
  handleWechatOaWebhookMessage,
  publishWechatOaMenu,
  sendWechatOaCustomText,
  WechatOaError
} from './wechat-oa.service'
import { buildWechatOaMenu } from './wechat-oa-menu'
import { WECHAT_OA_CONTACT_TEXT, WECHAT_OA_TEXT_ACK, WECHAT_OA_WELCOME_TEXT } from './wechat-oa-logic'

const TOKEN = 'callback-token'
const TIMESTAMP = '1700000000'
const NONCE = 'nonce-1'

function sign(token: string, timestamp: string, nonce: string): string {
  return createHash('sha1').update([token, timestamp, nonce].sort().join('')).digest('hex')
}

function inboundXml(fields: {
  from?: string
  to?: string
  createTime?: number
  msgType: string
  content?: string
  msgId?: string
  event?: string
  eventKey?: string
}): string {
  const lines = [
    '<xml>',
    `<ToUserName><![CDATA[${fields.to ?? 'gh_123'}]]></ToUserName>`,
    `<FromUserName><![CDATA[${fields.from ?? 'o_user_1'}]]></FromUserName>`,
    `<CreateTime>${fields.createTime ?? 1700000000}</CreateTime>`,
    `<MsgType><![CDATA[${fields.msgType}]]></MsgType>`
  ]
  if (fields.content !== undefined) lines.push(`<Content><![CDATA[${fields.content}]]></Content>`)
  if (fields.msgId !== undefined) lines.push(`<MsgId>${fields.msgId}</MsgId>`)
  if (fields.event !== undefined) lines.push(`<Event><![CDATA[${fields.event}]]></Event>`)
  if (fields.eventKey !== undefined) lines.push(`<EventKey><![CDATA[${fields.eventKey}]]></EventKey>`)
  lines.push('</xml>')
  return lines.join('\n')
}

function jsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 500,
    json: async () => body
  } as unknown as Response
}

function stubFetchSequence(responses: unknown[]): ReturnType<typeof vi.fn> {
  const queue = [...responses]
  const fetchMock = vi.fn(async () => jsonResponse(queue.length > 0 ? queue.shift() : { errcode: 0 }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.stubEnv('NODE_ENV', 'test')
  clearWechatOaTokenCache()
  prismaMock.wechatOaMessage.findUnique.mockResolvedValue(null)
  prismaMock.wechatOaMessage.create.mockResolvedValue({})
  prismaMock.wechatOaFollower.upsert.mockResolvedValue({})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  clearWechatOaTokenCache()
})

describe('wechat oa app config', () => {
  it('reads official account credentials and falls back to pay appid', () => {
    vi.stubEnv('WECHAT_OA_APPID', 'wx-oa')
    vi.stubEnv('WECHAT_OA_SECRET', 'oa-secret')
    expect(getWechatOaAppConfig()).toEqual({ appid: 'wx-oa', secret: 'oa-secret' })

    vi.stubEnv('WECHAT_OA_APPID', '')
    vi.stubEnv('WECHAT_PAY_APPID', 'wx-pay')
    expect(getWechatOaAppConfig()).toEqual({ appid: 'wx-pay', secret: 'oa-secret' })

    vi.stubEnv('WECHAT_OA_SECRET', '')
    expect(getWechatOaAppConfig()).toBeNull()
  })
})

describe('wechat oa webhook', () => {
  beforeEach(() => {
    vi.stubEnv('WECHAT_OA_TOKEN', TOKEN)
  })

  it('replies welcome text on subscribe and stores follower + event', async () => {
    const xml = inboundXml({ msgType: 'event', event: 'subscribe', createTime: 1700000000 })
    const reply = await handleWechatOaWebhookMessage({
      xml,
      signature: sign(TOKEN, TIMESTAMP, NONCE),
      timestamp: TIMESTAMP,
      nonce: NONCE,
      now: new Date('2026-12-27T00:00:00Z')
    })
    expect(reply).toContain('<ToUserName><![CDATA[o_user_1]]></ToUserName>')
    expect(reply).toContain('<FromUserName><![CDATA[gh_123]]></FromUserName>')
    expect(reply).toContain(`<Content><![CDATA[${WECHAT_OA_WELCOME_TEXT}]]></Content>`)
    expect(prismaMock.wechatOaFollower.upsert).toHaveBeenCalledWith({
      where: { openid: 'o_user_1' },
      create: {
        openid: 'o_user_1',
        subscribed: true,
        scene: '',
        subscribedAt: new Date('2026-12-27T00:00:00Z')
      },
      update: {
        subscribed: true,
        scene: '',
        subscribedAt: new Date('2026-12-27T00:00:00Z'),
        unsubscribedAt: null
      }
    })
    expect(prismaMock.wechatOaMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        openid: 'o_user_1',
        direction: 'in',
        msgType: 'event',
        dedupeKey: 'evt:o_user_1:1700000000:event:subscribe:',
        event: 'subscribe',
        content: '关注公众号'
      })
    })
  })

  it('records subscribe scene from a parameterized QR code', async () => {
    const xml = inboundXml({ msgType: 'event', event: 'subscribe', eventKey: 'qrscene_poster_a' })
    await handleWechatOaWebhookMessage({
      xml,
      signature: sign(TOKEN, TIMESTAMP, NONCE),
      timestamp: TIMESTAMP,
      nonce: NONCE
    })
    expect(prismaMock.wechatOaFollower.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ subscribed: true, scene: 'poster_a' })
      })
    )
    expect(prismaMock.wechatOaMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ content: '关注公众号（来源：poster_a）', eventKey: 'qrscene_poster_a' })
    })
  })

  it('acks user text messages and stores them', async () => {
    const xml = inboundXml({ msgType: 'text', content: '登录不上怎么办', msgId: '5566' })
    const reply = await handleWechatOaWebhookMessage({
      xml,
      signature: sign(TOKEN, TIMESTAMP, NONCE),
      timestamp: TIMESTAMP,
      nonce: NONCE
    })
    expect(reply).toContain(`<Content><![CDATA[${WECHAT_OA_TEXT_ACK}]]></Content>`)
    expect(prismaMock.wechatOaMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        msgType: 'text',
        dedupeKey: 'msg:5566',
        content: '登录不上怎么办'
      })
    })
  })

  it('replies to menu click keys and ignores unsubscribe', async () => {
    const clickXml = inboundXml({ msgType: 'event', event: 'CLICK', eventKey: 'contact_service' })
    const clickReply = await handleWechatOaWebhookMessage({
      xml: clickXml,
      signature: sign(TOKEN, TIMESTAMP, NONCE),
      timestamp: TIMESTAMP,
      nonce: NONCE
    })
    expect(clickReply).toContain(`<Content><![CDATA[${WECHAT_OA_CONTACT_TEXT}]]></Content>`)

    prismaMock.wechatOaFollower.upsert.mockClear()
    prismaMock.wechatOaMessage.create.mockClear()
    const unsubscribeXml = inboundXml({ msgType: 'event', event: 'unsubscribe', createTime: 1700000009 })
    const reply = await handleWechatOaWebhookMessage({
      xml: unsubscribeXml,
      signature: sign(TOKEN, TIMESTAMP, NONCE),
      timestamp: TIMESTAMP,
      nonce: NONCE
    })
    expect(reply).toBe('success')
    expect(prismaMock.wechatOaFollower.upsert).toHaveBeenCalledWith({
      where: { openid: 'o_user_1' },
      create: expect.objectContaining({ subscribed: false }),
      update: expect.objectContaining({ subscribed: false })
    })
  })

  it('does not store duplicates but still returns the auto reply', async () => {
    prismaMock.wechatOaMessage.findUnique.mockResolvedValue({ id: 'existing' })
    const xml = inboundXml({ msgType: 'text', content: '重复消息', msgId: '777' })
    const reply = await handleWechatOaWebhookMessage({
      xml,
      signature: sign(TOKEN, TIMESTAMP, NONCE),
      timestamp: TIMESTAMP,
      nonce: NONCE
    })
    expect(reply).toContain(`<Content><![CDATA[${WECHAT_OA_TEXT_ACK}]]></Content>`)
    expect(prismaMock.wechatOaFollower.upsert).not.toHaveBeenCalled()
    expect(prismaMock.wechatOaMessage.create).not.toHaveBeenCalled()
  })

  it('still replies when persisting fails', async () => {
    prismaMock.wechatOaMessage.create.mockRejectedValue(new Error('db down'))
    const xml = inboundXml({ msgType: 'event', event: 'subscribe' })
    const reply = await handleWechatOaWebhookMessage({
      xml,
      signature: sign(TOKEN, TIMESTAMP, NONCE),
      timestamp: TIMESTAMP,
      nonce: NONCE
    })
    expect(reply).toContain('欢迎关注知语观己')
    expect(console.error).toHaveBeenCalled()
  })

  it('rejects invalid signatures and bad xml', async () => {
    await expect(
      handleWechatOaWebhookMessage({
        xml: inboundXml({ msgType: 'text', content: 'hi', msgId: '1' }),
        signature: 'f'.repeat(40),
        timestamp: TIMESTAMP,
        nonce: NONCE
      })
    ).rejects.toMatchObject({ code: 'WECHAT_OA_SIGNATURE_INVALID', status: 403 })
    expect(prismaMock.wechatOaMessage.findUnique).not.toHaveBeenCalled()

    await expect(
      handleWechatOaWebhookMessage({
        xml: '<not-xml>',
        signature: sign(TOKEN, TIMESTAMP, NONCE),
        timestamp: TIMESTAMP,
        nonce: NONCE
      })
    ).rejects.toMatchObject({ code: 'WECHAT_OA_BAD_XML', status: 400 })
  })

  it('reports missing callback token', async () => {
    vi.stubEnv('WECHAT_OA_TOKEN', '')
    await expect(
      handleWechatOaWebhookMessage({
        xml: inboundXml({ msgType: 'text', content: 'hi', msgId: '1' }),
        signature: 'x',
        timestamp: TIMESTAMP,
        nonce: NONCE
      })
    ).rejects.toMatchObject({ code: 'WECHAT_OA_WEBHOOK_NOT_CONFIGURED', status: 503 })
  })
})

describe('wechat oa access token', () => {
  it('fetches a stable token once and caches it', async () => {
    vi.stubEnv('WECHAT_OA_APPID', 'wx-oa')
    vi.stubEnv('WECHAT_OA_SECRET', 'oa-secret')
    vi.stubEnv('WECHAT_PAY_APPID', '')
    const fetchMock = stubFetchSequence([{ access_token: 'tok-1', expires_in: 7200 }])

    await expect(getWechatOaAccessToken()).resolves.toBe('tok-1')
    await expect(getWechatOaAccessToken()).resolves.toBe('tok-1')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.weixin.qq.com/cgi-bin/stable_token')
    expect(JSON.parse(String(init.body))).toEqual({
      grant_type: 'client_credential',
      appid: 'wx-oa',
      secret: 'oa-secret',
      force_refresh: false
    })
  })

  it('requires credentials and surfaces WeChat errors', async () => {
    vi.stubEnv('WECHAT_OA_APPID', '')
    vi.stubEnv('WECHAT_PAY_APPID', '')
    vi.stubEnv('WECHAT_OA_SECRET', '')
    await expect(getWechatOaAccessToken()).rejects.toBeInstanceOf(WechatOaError)
    await expect(getWechatOaAccessToken()).rejects.toMatchObject({ code: 'WECHAT_OA_NOT_CONFIGURED' })

    clearWechatOaTokenCache()
    vi.stubEnv('WECHAT_OA_APPID', 'wx-oa')
    vi.stubEnv('WECHAT_OA_SECRET', 'oa-secret')
    stubFetchSequence([{ errcode: 40164, errmsg: 'invalid ip 1.2.3.4, not in whitelist' }])
    await expect(getWechatOaAccessToken()).rejects.toMatchObject({
      code: 'WECHAT_OA_TOKEN_40164',
      message: 'invalid ip 1.2.3.4, not in whitelist'
    })
  })
})

describe('wechat oa customer service messages', () => {
  beforeEach(() => {
    vi.stubEnv('WECHAT_OA_APPID', 'wx-oa')
    vi.stubEnv('WECHAT_OA_SECRET', 'oa-secret')
  })

  it('sends a text message through the custom message API', async () => {
    const fetchMock = stubFetchSequence([{ access_token: 'tok-1', expires_in: 7200 }, { errcode: 0 }])
    await sendWechatOaCustomText('o_user_1', '您好，已处理')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit]
    expect(url).toBe('https://api.weixin.qq.com/cgi-bin/message/custom/send?access_token=tok-1')
    expect(JSON.parse(String(init.body))).toEqual({
      touser: 'o_user_1',
      msgtype: 'text',
      text: { content: '您好，已处理' }
    })
  })

  it('maps reply-window errors to a friendly code', async () => {
    stubFetchSequence([{ access_token: 'tok-1', expires_in: 7200 }, { errcode: 45015, errmsg: 'out of time' }])
    await expect(sendWechatOaCustomText('o_user_1', '在吗')).rejects.toMatchObject({
      code: 'WECHAT_OA_REPLY_WINDOW_EXPIRED',
      status: 400
    })
  })

  it('refreshes an expired token and retries once', async () => {
    const fetchMock = stubFetchSequence([
      { access_token: 'tok-old', expires_in: 7200 },
      { errcode: 40001, errmsg: 'invalid credential' },
      { access_token: 'tok-new', expires_in: 7200 },
      { errcode: 0 }
    ])
    await sendWechatOaCustomText('o_user_1', '重试发送')
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect((fetchMock.mock.calls[1] as [string])[0]).toContain('access_token=tok-old')
    expect((fetchMock.mock.calls[3] as [string])[0]).toContain('access_token=tok-new')
    const refreshedBody = JSON.parse(String((fetchMock.mock.calls[2] as [string, RequestInit])[1].body))
    expect(refreshedBody.force_refresh).toBe(true)
  })
})

describe('wechat oa menu publishing', () => {
  beforeEach(() => {
    vi.stubEnv('WECHAT_OA_APPID', 'wx-oa')
    vi.stubEnv('WECHAT_OA_SECRET', 'oa-secret')
  })

  it('posts the menu definition to menu/create', async () => {
    const menu = buildWechatOaMenu()
    const fetchMock = stubFetchSequence([{ access_token: 'tok-1', expires_in: 7200 }, { errcode: 0, errmsg: 'ok' }])
    await publishWechatOaMenu(menu)
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit]
    expect(url).toBe('https://api.weixin.qq.com/cgi-bin/menu/create?access_token=tok-1')
    expect(JSON.parse(String(init.body))).toEqual(menu)
  })

  it('throws when WeChat rejects the menu', async () => {
    stubFetchSequence([
      { access_token: 'tok-1', expires_in: 7200 },
      { errcode: 48001, errmsg: 'api unauthorized' }
    ])
    await expect(publishWechatOaMenu(buildWechatOaMenu())).rejects.toMatchObject({
      code: 'WECHAT_OA_MENU_48001',
      message: 'api unauthorized'
    })
  })
})
