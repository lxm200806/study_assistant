import test from 'node:test'
import assert from 'node:assert/strict'
import { BOOK_PLANS, bookListOf, dailyPlan, groupForIndex, hashFraction, localParts, usernameOf } from '../src/plans.mjs'

const baseConfig = {
  startHour: 6,
  endHour: 22,
  minMinutes: 30,
  maxMinutes: 60,
  capMinutes: 120,
  longRatio: 0.2
}

test('用户名与分组规则', () => {
  assert.equal(usernameOf('bot', 1), 'bot001')
  assert.equal(usernameOf('bot', 200), 'bot200')
  assert.equal(groupForIndex(1), 'pep')
  assert.equal(groupForIndex(2), 'jt')
  assert.equal(groupForIndex(3), 'powerup_od')
  assert.equal(groupForIndex(4), 'cambridge')
  assert.equal(groupForIndex(5), 'kew')
  assert.equal(groupForIndex(6), 'xsw')
  assert.equal(groupForIndex(7), 'pep')
  assert.equal(groupForIndex(200), 'jt')
})

test('书单分组完整且无重复', () => {
  assert.equal(BOOK_PLANS.pep.length, 24)
  assert.equal(BOOK_PLANS.pep[0], 'pep-g1a-2024')
  assert.equal(BOOK_PLANS.pep.at(-1), 'pep-s-x4')
  assert.equal(BOOK_PLANS.jt.length, 10)
  assert.equal(BOOK_PLANS.jt[0], 'jt-g1a-2024')
  // Power Up 学完接 Oxford Discover
  assert.deepEqual(BOOK_PLANS.powerup_od.slice(0, 5), ['pu-0', 'pu-1', 'pu-2', 'pu-3', 'pu-4'])
  assert.equal(BOOK_PLANS.powerup_od[5], 'od-f')
  assert.equal(BOOK_PLANS.powerup_od.at(-1), 'od-6')
  assert.deepEqual(BOOK_PLANS.cambridge, ['mse-ket', 'mse-pet'])
  assert.deepEqual(BOOK_PLANS.kew, ['kew1200', 'kew4500', 'kew7200'])
  assert.equal(BOOK_PLANS.xsw.length, 7)
  for (const list of Object.values(BOOK_PLANS)) {
    assert.equal(new Set(list).size, list.length)
  }
  assert.equal(bookListOf('unknown').length, BOOK_PLANS.pep.length)
})

test('localParts 按北京时间换算日期与分钟', () => {
  const parts = localParts(new Date('2026-12-28T16:30:00Z'), 'Asia/Shanghai')
  assert.equal(parts.dateKey, '2026-12-29')
  assert.equal(parts.minuteOfDay, 30)
  const noon = localParts(new Date('2026-12-28T04:05:00Z'), 'Asia/Shanghai')
  assert.equal(noon.dateKey, '2026-12-28')
  assert.equal(noon.minuteOfDay, 12 * 60 + 5)
})

test('每日计划确定性、时长与时间窗有界', () => {
  const a = dailyPlan(baseConfig, 7, '2026-12-28')
  const b = dailyPlan(baseConfig, 7, '2026-12-28')
  assert.deepEqual(a, b)
  assert.ok(a.targetMs >= 30 * 60_000 && a.targetMs <= 60 * 60_000)
  assert.ok(a.startMinute >= 6 * 60 && a.startMinute + a.targetMs / 60_000 <= 22 * 60 + 1)

  // longRatio=0 全部 30–60 分钟；longRatio=1 全部 60–120 分钟
  for (let index = 1; index <= 60; index++) {
    const normal = dailyPlan({ ...baseConfig, longRatio: 0 }, index, '2026-12-28')
    assert.ok(normal.targetMs >= 30 * 60_000 && normal.targetMs <= 60 * 60_000)
    const long = dailyPlan({ ...baseConfig, longRatio: 1 }, index, '2026-12-28')
    assert.ok(long.targetMs >= 60 * 60_000 && long.targetMs <= 120 * 60_000)
  }
})

test('同一天不同账号的计划有差异（错峰）', () => {
  const starts = new Set()
  const targets = new Set()
  for (let index = 1; index <= 30; index++) {
    const plan = dailyPlan(baseConfig, index, '2026-12-28')
    starts.add(plan.startMinute)
    targets.add(Math.round(plan.targetMs / 60_000))
  }
  assert.ok(starts.size > 20)
  assert.ok(targets.size > 20)
  assert.ok(hashFraction('x', 1) !== hashFraction('x', 2))
})
