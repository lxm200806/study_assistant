import { beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => ({
  systemSetting: {
    findUnique: vi.fn(),
    upsert: vi.fn()
  }
}))

vi.mock('../prisma/client', () => ({ default: prismaMock }))

import {
  BOT_CONTROL_KEY,
  BOT_STATUS_KEY,
  dateKeyInTimezone,
  getBotControl,
  getBotStatus,
  isBotStatusOnline,
  mergeBotControlPatch,
  normalizeBotControl,
  saveBotStatus,
  sanitizeBotStatus,
  updateBotControl,
  type BotStatus
} from './bot-control.service'

function makeStatus(over: Partial<BotStatus> = {}): BotStatus {
  return {
    at: '2026-12-29T10:00:00.000Z',
    dateKey: '2026-12-29',
    tz: 'Asia/Shanghai',
    paused: false,
    concurrency: 16,
    total: 2,
    running: 1,
    done: 1,
    pending: 0,
    memory: { '9': 1, '8': 1, '6': 0 },
    config: {
      concurrency: 16,
      pollMs: 15_000,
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
        spentMin: 58,
        targetMin: 58,
        startMin: 438
      },
      {
        u: 'bot002',
        group: 'jt',
        memory: 9,
        book: 'jt-g1a-2024',
        status: 'running',
        spentMin: 12,
        targetMin: 40,
        startMin: 545
      }
    ],
    ...over
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  prismaMock.systemSetting.findUnique.mockResolvedValue(null)
  prismaMock.systemSetting.upsert.mockResolvedValue({})
})

describe('bot control normalize / merge', () => {
  it('缺省/垃圾输入回退为默认控制项', () => {
    expect(normalizeBotControl(null)).toEqual({
      paused: false,
      concurrency: null,
      plan: null,
      pausedAccounts: []
    })
    expect(normalizeBotControl('junk')).toEqual(normalizeBotControl(null))
    expect(normalizeBotControl({ paused: 'yes', concurrency: '10', plan: [] })).toEqual(
      normalizeBotControl(null)
    )
    expect(normalizeBotControl({ paused: true })).toMatchObject({ paused: true })
  })

  it('并发数只接受 1–200 的整数', () => {
    expect(normalizeBotControl({ concurrency: 32 }).concurrency).toBe(32)
    expect(normalizeBotControl({ concurrency: 1 }).concurrency).toBe(1)
    expect(normalizeBotControl({ concurrency: 200 }).concurrency).toBe(200)
    for (const bad of [0, -1, 201, 1.5, Number.NaN, '5', null]) {
      expect(normalizeBotControl({ concurrency: bad }).concurrency).toBeNull()
    }
  })

  it('时长计划四项齐全且 最短≤正常≤封顶、比例 0–1 才生效', () => {
    const valid = { minMinutes: 30, maxMinutes: 60, capMinutes: 120, longRatio: 0.2 }
    expect(normalizeBotControl({ plan: valid }).plan).toEqual(valid)
    expect(normalizeBotControl({ plan: { ...valid, minMinutes: 70 } }).plan).toBeNull()
    expect(normalizeBotControl({ plan: { ...valid, maxMinutes: 130 } }).plan).toBeNull()
    expect(normalizeBotControl({ plan: { ...valid, longRatio: 1.5 } }).plan).toBeNull()
    expect(normalizeBotControl({ plan: { ...valid, capMinutes: 0 } }).plan).toBeNull()
    expect(normalizeBotControl({ plan: { minMinutes: 30, maxMinutes: 60 } }).plan).toBeNull()
  })

  it('单号暂停名单去空格、去重、丢弃空串/超长，最多 500 个', () => {
    const control = normalizeBotControl({
      pausedAccounts: [' bot001 ', 'bot001', '', 42, 'x'.repeat(65), 'bot002']
    })
    expect(control.pausedAccounts).toEqual(['bot001', 'bot002'])
    const many = Array.from({ length: 600 }, (_, i) => `bot${i}`)
    expect(normalizeBotControl({ pausedAccounts: many }).pausedAccounts).toHaveLength(500)
  })

  it('补丁合并：缺省保持、显式 null 清空、名单整体替换', () => {
    const current = normalizeBotControl({
      paused: false,
      concurrency: 10,
      plan: { minMinutes: 30, maxMinutes: 60, capMinutes: 120, longRatio: 0.2 },
      pausedAccounts: ['bot001']
    })
    expect(mergeBotControlPatch(current, { paused: true })).toEqual({ ...current, paused: true })
    expect(mergeBotControlPatch(current, { concurrency: null })).toEqual({
      ...current,
      concurrency: null
    })
    expect(mergeBotControlPatch(current, { plan: null })).toEqual({ ...current, plan: null })
    expect(mergeBotControlPatch(current, { pausedAccounts: [] })).toEqual({
      ...current,
      pausedAccounts: []
    })
  })
})

describe('bot status online / timezone / sanitize', () => {
  it('在线窗口至少 45 秒，并随心跳里的 pollMs 放宽', () => {
    const now = Date.parse('2026-12-29T10:01:00.000Z')
    expect(isBotStatusOnline(null, now)).toBe(false)
    expect(isBotStatusOnline(makeStatus({ at: '2026-12-29T10:00:30.000Z' }), now)).toBe(true)
    expect(isBotStatusOnline(makeStatus({ at: '2026-12-29T10:00:00.000Z' }), now)).toBe(false)
    const slow = makeStatus({
      at: '2026-12-29T09:59:00.000Z',
      config: { ...makeStatus().config, pollMs: 60_000 }
    })
    // 3 × 60s = 180s 窗口，60 秒前的心跳仍算在线
    expect(isBotStatusOnline(slow, now)).toBe(true)
    expect(isBotStatusOnline(makeStatus({ at: 'not-a-date' }), now)).toBe(false)
  })

  it('dateKeyInTimezone 按指定时区算日期，非法时区回退 UTC', () => {
    const instant = Date.parse('2026-12-29T16:30:00.000Z')
    expect(dateKeyInTimezone('Asia/Shanghai', instant)).toBe('2026-12-30')
    expect(dateKeyInTimezone('UTC', instant)).toBe('2026-12-29')
    expect(dateKeyInTimezone('Not/AZone', instant)).toBe('2026-12-29')
    expect(dateKeyInTimezone('', instant)).toBe('2026-12-30')
  })

  it('sanitizeBotStatus 拒绝缺核心字段，补齐计数默认值', () => {
    expect(sanitizeBotStatus(null)).toBeNull()
    expect(sanitizeBotStatus({ dateKey: '2026-12-29' })).toBeNull()
    expect(sanitizeBotStatus({ at: 'bad', dateKey: '2026-12-29' })).toBeNull()
    const cleaned = sanitizeBotStatus({
      at: '2026-12-29T10:00:00.000Z',
      dateKey: '2026-12-29',
      accounts: [{ u: 'bot001', status: 'weird' }, 'junk']
    })
    expect(cleaned).not.toBeNull()
    expect(cleaned?.tz).toBe('Asia/Shanghai')
    expect(cleaned?.total).toBe(1)
    expect(cleaned?.config.pollMs).toBe(15_000)
    expect(cleaned?.accounts).toEqual([
      {
        u: 'bot001',
        group: '',
        memory: 0,
        book: '',
        status: 'waiting',
        spentMin: 0,
        targetMin: 0,
        startMin: 0
      }
    ])
  })
})

describe('bot control/status storage', () => {
  it('getBotControl：缺行或坏 JSON 回退默认', async () => {
    await expect(getBotControl()).resolves.toEqual(normalizeBotControl(null))
    prismaMock.systemSetting.findUnique.mockResolvedValue({ value: '{broken' })
    await expect(getBotControl()).resolves.toEqual(normalizeBotControl(null))
    prismaMock.systemSetting.findUnique.mockResolvedValue({
      value: JSON.stringify({ paused: true, concurrency: 24, pausedAccounts: ['bot002'] })
    })
    await expect(getBotControl()).resolves.toEqual({
      paused: true,
      concurrency: 24,
      plan: null,
      pausedAccounts: ['bot002']
    })
  })

  it('updateBotControl 读-合并-写回 bot.control', async () => {
    prismaMock.systemSetting.findUnique.mockResolvedValue({
      value: JSON.stringify({ paused: false, concurrency: 10, pausedAccounts: ['bot001'] })
    })
    const next = await updateBotControl({ concurrency: null, paused: true })
    expect(next).toEqual({ paused: true, concurrency: null, plan: null, pausedAccounts: ['bot001'] })
    expect(prismaMock.systemSetting.upsert).toHaveBeenCalledWith({
      where: { key: BOT_CONTROL_KEY },
      create: { key: BOT_CONTROL_KEY, value: JSON.stringify(next) },
      update: { value: JSON.stringify(next) }
    })
  })

  it('saveBotStatus 落库 bot.status，getBotStatus 坏 JSON 返回 null', async () => {
    const status = makeStatus()
    await saveBotStatus(status)
    expect(prismaMock.systemSetting.upsert).toHaveBeenCalledWith({
      where: { key: BOT_STATUS_KEY },
      create: { key: BOT_STATUS_KEY, value: JSON.stringify(status) },
      update: { value: JSON.stringify(status) }
    })
    await expect(saveBotStatus({ ...status, at: '' })).rejects.toThrow('INVALID_BOT_STATUS')

    prismaMock.systemSetting.findUnique.mockResolvedValue({ value: JSON.stringify(status) })
    await expect(getBotStatus()).resolves.toEqual(status)
    prismaMock.systemSetting.findUnique.mockResolvedValue({ value: 'oops' })
    await expect(getBotStatus()).resolves.toBeNull()
  })
})
