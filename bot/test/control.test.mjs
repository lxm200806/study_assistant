import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildStatusSnapshot,
  effectiveConcurrency,
  isAccountPaused,
  mergedPlanConfig,
  normalizeRemoteControl
} from '../src/control.mjs'
import { dailyPlan } from '../src/plans.mjs'

const DATE = '2026-12-29'

function makeConfig(over = {}) {
  return {
    timezone: 'Asia/Shanghai',
    concurrency: 16,
    controlPollMs: 15_000,
    minMinutes: 30,
    maxMinutes: 60,
    capMinutes: 120,
    longRatio: 0.2,
    startHour: 6,
    endHour: 22,
    ...over
  }
}

function makeClient(over = {}) {
  return {
    index: 1,
    username: 'bot001',
    account: { group: 'pep', bookIndex: 0, daily: {} },
    memoryScore: 8,
    running: false,
    ...over
  }
}

test('控制项收敛：非法字段忽略，回退默认', () => {
  assert.deepEqual(normalizeRemoteControl(null), {
    paused: false,
    concurrency: null,
    plan: null,
    pausedAccounts: new Set()
  })
  assert.deepEqual(normalizeRemoteControl('junk'), normalizeRemoteControl(null))
  assert.equal(normalizeRemoteControl({ concurrency: 0 }).concurrency, null)
  assert.equal(normalizeRemoteControl({ concurrency: 201 }).concurrency, null)
  assert.equal(normalizeRemoteControl({ concurrency: 1.5 }).concurrency, null)
  assert.equal(normalizeRemoteControl({ concurrency: 24 }).concurrency, 24)
  const validPlan = { minMinutes: 30, maxMinutes: 60, capMinutes: 120, longRatio: 0.2 }
  assert.deepEqual(normalizeRemoteControl({ plan: validPlan }).plan, validPlan)
  assert.equal(normalizeRemoteControl({ plan: { ...validPlan, minMinutes: 70 } }).plan, null)
  assert.equal(normalizeRemoteControl({ plan: { ...validPlan, longRatio: 2 } }).plan, null)
  const control = normalizeRemoteControl({
    paused: true,
    pausedAccounts: [' bot001 ', 'bot001', '', 5, 'bot002']
  })
  assert.equal(control.paused, true)
  assert.deepEqual([...control.pausedAccounts], ['bot001', 'bot002'])
})

test('全局暂停/单号暂停与生效并发', () => {
  const control = normalizeRemoteControl({ pausedAccounts: ['bot002'] })
  assert.equal(isAccountPaused(control, 'bot001'), false)
  assert.equal(isAccountPaused(control, 'bot002'), true)
  assert.equal(isAccountPaused({ paused: true, pausedAccounts: new Set() }, 'bot001'), true)
  assert.equal(isAccountPaused(null, 'bot001'), false)

  assert.equal(effectiveConcurrency(normalizeRemoteControl({ concurrency: 24 }), 16), 24)
  assert.equal(effectiveConcurrency(normalizeRemoteControl(null), 16), 16)
  assert.equal(effectiveConcurrency(normalizeRemoteControl(null), 0), 1)
})

test('时长计划合并：只覆盖四项参数，其余配置保持', () => {
  const config = makeConfig()
  assert.equal(mergedPlanConfig(config, normalizeRemoteControl(null)), config)
  const merged = mergedPlanConfig(
    config,
    normalizeRemoteControl({ plan: { minMinutes: 20, maxMinutes: 40, capMinutes: 90, longRatio: 0.3 } })
  )
  assert.equal(merged.minMinutes, 20)
  assert.equal(merged.maxMinutes, 40)
  assert.equal(merged.capMinutes, 90)
  assert.equal(merged.longRatio, 0.3)
  assert.equal(merged.startHour, 6)
  assert.equal(merged.endHour, 22)
  assert.equal(merged.timezone, 'Asia/Shanghai')
})

test('心跳快照：状态优先级与进度、计数、记忆力分布', () => {
  const config = makeConfig()
  const now = new Date('2026-12-29T03:00:00.000Z')
  const doneDaily = { targetMs: 58 * 60_000, startMinute: 438, spentMs: 58 * 60_000, done: true }
  const runningDaily = { targetMs: 40 * 60_000, startMinute: 545, spentMs: 12 * 60_000, done: false }
  const clients = [
    makeClient({ index: 1, username: 'bot001', memoryScore: 8, account: { group: 'pep', bookIndex: 0, daily: { [DATE]: doneDaily } } }),
    makeClient({
      index: 2,
      username: 'bot002',
      memoryScore: 9,
      running: true,
      account: { group: 'jt', bookIndex: 1, daily: { [DATE]: runningDaily } }
    }),
    makeClient({ index: 3, username: 'bot003', memoryScore: 6, account: { group: 'kew', bookIndex: 0, daily: {} } }),
    makeClient({ index: 4, username: 'bot004', memoryScore: 8, account: { group: 'pep', bookIndex: 0, daily: {} } })
  ]
  const plan = { minMinutes: 10, maxMinutes: 20, capMinutes: 30, longRatio: 1 }
  const control = normalizeRemoteControl({
    concurrency: 24,
    plan,
    pausedAccounts: ['bot004']
  })
  const snapshot = buildStatusSnapshot({ clients, dateKey: DATE, control, config, now })

  assert.equal(snapshot.at, now.toISOString())
  assert.equal(snapshot.dateKey, DATE)
  assert.equal(snapshot.tz, 'Asia/Shanghai')
  assert.equal(snapshot.paused, false)
  assert.equal(snapshot.concurrency, 24)
  assert.equal(snapshot.total, 4)
  assert.equal(snapshot.done, 1)
  assert.equal(snapshot.running, 1)
  assert.equal(snapshot.pending, 2)
  assert.deepEqual(snapshot.memory, { 9: 1, 8: 2, 6: 1 })
  assert.equal(snapshot.config.pollMs, 15_000)
  assert.equal(snapshot.config.minMinutes, 10)
  assert.equal(snapshot.config.capMinutes, 30)

  const byUser = Object.fromEntries(snapshot.accounts.map(a => [a.u, a]))
  assert.equal(byUser.bot001.status, 'done')
  assert.equal(byUser.bot001.spentMin, 58)
  assert.equal(byUser.bot001.targetMin, 58)
  assert.equal(byUser.bot001.startMin, 438)
  assert.equal(byUser.bot001.book, 'pep-g1a-2024')

  assert.equal(byUser.bot002.status, 'running')
  assert.equal(byUser.bot002.spentMin, 12)
  assert.equal(byUser.bot002.book, 'jt-g1b-2025')

  assert.equal(byUser.bot003.status, 'waiting')
  assert.equal(byUser.bot003.book, 'kew1200')
  // 未生成今日计划的账号按合并后的时长计划即时推算，不改客户端状态
  const peek = dailyPlan(mergedPlanConfig(config, control), 3, DATE)
  assert.equal(byUser.bot003.targetMin, Math.round(peek.targetMs / 60_000))
  assert.ok(byUser.bot003.targetMin >= 20 && byUser.bot003.targetMin <= 30)
  assert.equal(clients[2].account.daily[DATE], undefined)

  assert.equal(byUser.bot004.status, 'paused')
})

test('全局暂停：已完成的仍显示 done，学习中仍显示 running，其余为 paused', () => {
  const config = makeConfig()
  const now = new Date('2026-12-29T03:00:00.000Z')
  const clients = [
    makeClient({
      index: 1,
      username: 'bot001',
      account: { group: 'pep', bookIndex: 0, daily: { [DATE]: { targetMs: 60_000, startMinute: 400, spentMs: 60_000, done: true } } }
    }),
    makeClient({
      index: 2,
      username: 'bot002',
      running: true,
      account: { group: 'pep', bookIndex: 0, daily: { [DATE]: { targetMs: 60_000, startMinute: 400, spentMs: 10_000, done: false } } }
    }),
    makeClient({ index: 3, username: 'bot003', account: { group: 'pep', bookIndex: 0, daily: {} } })
  ]
  const control = normalizeRemoteControl({ paused: true })
  const snapshot = buildStatusSnapshot({ clients, dateKey: DATE, control, config, now })
  assert.equal(snapshot.paused, true)
  assert.deepEqual(
    snapshot.accounts.map(a => [a.u, a.status]),
    [
      ['bot001', 'done'],
      ['bot002', 'running'],
      ['bot003', 'paused']
    ]
  )
  assert.equal(snapshot.pending, 1)
})
