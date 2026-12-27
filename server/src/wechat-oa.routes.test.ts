import { createHash } from 'node:crypto'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => ({
  wechatOaMessage: { findUnique: vi.fn(), create: vi.fn() },
  wechatOaFollower: { upsert: vi.fn() }
}))

vi.mock('./prisma/client', () => ({ default: prismaMock }))

const TOKEN = 'route-token'
const TIMESTAMP = '1700000000'
const NONCE = 'route-nonce'

function sign(token: string, timestamp: string, nonce: string): string {
  return createHash('sha1').update([token, timestamp, nonce].sort().join('')).digest('hex')
}

function subscribeXml(): string {
  return [
    '<xml>',
    '<ToUserName><![CDATA[gh_123]]></ToUserName>',
    '<FromUserName><![CDATA[o_user_1]]></FromUserName>',
    '<CreateTime>1700000000</CreateTime>',
    '<MsgType><![CDATA[event]]></MsgType>',
    '<Event><![CDATA[subscribe]]></Event>',
    '</xml>'
  ].join('')
}

describe('wechat oa webhook routes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('NODE_ENV', 'test')
    vi.stubEnv('JWT_SECRET', 'test_secret_at_least_32_characters_long')
    vi.stubEnv('WECHAT_OA_TOKEN', TOKEN)
    prismaMock.wechatOaMessage.findUnique.mockResolvedValue(null)
    prismaMock.wechatOaMessage.create.mockResolvedValue({})
    prismaMock.wechatOaFollower.upsert.mockResolvedValue({})
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('echoes echostr when GET verification signature matches', async () => {
    const { createApp } = await import('./app')
    const res = await request(createApp()).get('/api/wechat/oa/webhook').query({
      signature: sign(TOKEN, TIMESTAMP, NONCE),
      timestamp: TIMESTAMP,
      nonce: NONCE,
      echostr: 'echo-123'
    })
    expect(res.status).toBe(200)
    expect(res.text).toBe('echo-123')
  }, 30_000)

  it('rejects GET verification with a bad signature and when unconfigured', async () => {
    const { createApp } = await import('./app')
    const bad = await request(createApp()).get('/api/wechat/oa/webhook').query({
      signature: 'f'.repeat(40),
      timestamp: TIMESTAMP,
      nonce: NONCE,
      echostr: 'echo-123'
    })
    expect(bad.status).toBe(403)

    vi.stubEnv('WECHAT_OA_TOKEN', '')
    const unconfigured = await request(createApp()).get('/api/wechat/oa/webhook').query({
      signature: sign(TOKEN, TIMESTAMP, NONCE),
      timestamp: TIMESTAMP,
      nonce: NONCE,
      echostr: 'echo-123'
    })
    expect(unconfigured.status).toBe(503)
  }, 30_000)

  it('parses text/xml POST and replies with welcome XML', async () => {
    const { createApp } = await import('./app')
    const res = await request(createApp())
      .post('/api/wechat/oa/webhook')
      .query({ signature: sign(TOKEN, TIMESTAMP, NONCE), timestamp: TIMESTAMP, nonce: NONCE })
      .set('Content-Type', 'text/xml')
      .send(subscribeXml())
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toContain('application/xml')
    expect(res.text).toContain('<Content><![CDATA[欢迎关注知语观己。')
    expect(prismaMock.wechatOaFollower.upsert).toHaveBeenCalled()
    expect(prismaMock.wechatOaMessage.create).toHaveBeenCalled()
  }, 30_000)

  it('rejects POST with a bad signature without touching storage', async () => {
    const { createApp } = await import('./app')
    const res = await request(createApp())
      .post('/api/wechat/oa/webhook')
      .query({ signature: 'f'.repeat(40), timestamp: TIMESTAMP, nonce: NONCE })
      .set('Content-Type', 'text/xml')
      .send(subscribeXml())
    expect(res.status).toBe(403)
    expect(prismaMock.wechatOaMessage.create).not.toHaveBeenCalled()
  }, 30_000)
})
