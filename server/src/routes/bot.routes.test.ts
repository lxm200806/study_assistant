import express from 'express'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const svc = vi.hoisted(() => ({
  getBotControl: vi.fn(),
  saveBotStatus: vi.fn()
}))

vi.mock('../services/bot-control.service', () => ({
  getBotControl: svc.getBotControl,
  saveBotStatus: svc.saveBotStatus
}))

import botRoutes from './bot.routes'

function buildApp() {
  const app = express()
  app.use(express.json())
  app.use('/api/bot', botRoutes)
  return app
}

function statusBody(over: Record<string, unknown> = {}) {
  return {
    at: '2026-12-29T10:00:00.000Z',
    dateKey: '2026-12-29',
    tz: 'Asia/Shanghai',
    paused: false,
    concurrency: 16,
    total: 1,
    running: 0,
    done: 1,
    pending: 0,
    memory: { '9': 0, '8': 1, '6': 0 },
    config: {
      concurrency: 16,
      pollMs: 15000,
      minMinutes: 30,
      maxMinutes: 60,
      capMinutes: 120,
      longRatio: 0.2,
      startHour: 6,
      endHour: 22
    },
    accounts: [
      {
        u: 'bot001',
        group: 'pep',
        memory: 8,
        book: 'pep-g1a-2024',
        status: 'done',
        spentMin: 12,
        targetMin: 12,
        startMin: 400
      }
    ],
    ...over
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('BOT_CONTROL_TOKEN', 'test-bot-token')
  svc.getBotControl.mockResolvedValue({
    paused: false,
    concurrency: null,
    plan: null,
    pausedAccounts: []
  })
  svc.saveBotStatus.mockImplementation(async (status: unknown) => status)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('bot control channel', () => {
  it('未配置 BOT_CONTROL_TOKEN 时通道关闭（503）', async () => {
    vi.stubEnv('BOT_CONTROL_TOKEN', '')
    const res = await request(buildApp()).get('/api/bot/control')
    expect(res.status).toBe(503)
    expect(res.body.code).toBe('BOT_CONTROL_DISABLED')
  })

  it('缺少或错误的 X-Bot-Token 返回 401', async () => {
    const app = buildApp()
    const missing = await request(app).get('/api/bot/control')
    expect(missing.status).toBe(401)
    expect(missing.body.code).toBe('BOT_TOKEN_INVALID')
    const wrong = await request(app).get('/api/bot/control').set('X-Bot-Token', 'nope')
    expect(wrong.status).toBe(401)
    const lengthMismatch = await request(app)
      .get('/api/bot/control')
      .set('X-Bot-Token', 'test-bot-token-longer')
    expect(lengthMismatch.status).toBe(401)
  })

  it('正确 token 拉取控制项并禁止缓存', async () => {
    const res = await request(buildApp()).get('/api/bot/control').set('X-Bot-Token', 'test-bot-token')
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body).toEqual({
      success: true,
      data: { paused: false, concurrency: null, plan: null, pausedAccounts: [] }
    })
  })

  it('上报心跳：合法载荷落库，非法载荷 400', async () => {
    const app = buildApp()
    const ok = await request(app)
      .post('/api/bot/status')
      .set('X-Bot-Token', 'test-bot-token')
      .send(statusBody())
    expect(ok.status).toBe(200)
    expect(svc.saveBotStatus).toHaveBeenCalledTimes(1)
    expect(svc.saveBotStatus.mock.calls[0][0]).toMatchObject({ dateKey: '2026-12-29', done: 1 })

    const bad = await request(app)
      .post('/api/bot/status')
      .set('X-Bot-Token', 'test-bot-token')
      .send(statusBody({ at: '2026-12-29 10:00:00' }))
    expect(bad.status).toBe(400)
    expect(bad.body.code).toBe('INVALID_REQUEST')

    const badState = await request(app)
      .post('/api/bot/status')
      .set('X-Bot-Token', 'test-bot-token')
      .send(
        statusBody({
          accounts: [
            {
              u: 'bot001',
              group: 'pep',
              memory: 8,
              book: 'pep-g1a-2024',
              status: 'flying',
              spentMin: 1,
              targetMin: 2,
              startMin: 10
            }
          ]
        })
      )
    expect(badState.status).toBe(400)
    expect(svc.saveBotStatus).toHaveBeenCalledTimes(1)
  })
})
