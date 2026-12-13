import { describe, expect, it } from 'vitest'
import { USERNAME_WAITS_MS, SMS_WAITS_MS, visitDecision } from './register-throttle'

const today = '2026-12-13'

describe('注册访问间隔', () => {
  it('检查用户名：10秒、30秒、1分钟、10分钟，第6次要到第二天', () => {
    expect(USERNAME_WAITS_MS).toEqual([0, 10_000, 30_000, 60_000, 600_000])
    let state = null as { count: number; lastAt: number; day: string } | null
    const steps = [0, 10_000, 30_000, 60_000, 600_000]
    let now = 0
    for (const wait of steps) {
      const blocked = visitDecision(state, now + Math.max(0, wait - 1), today, USERNAME_WAITS_MS)
      if (wait > 0) expect(blocked.ok).toBe(false)
      now += wait
      const allowed = visitDecision(state, now, today, USERNAME_WAITS_MS)
      expect(allowed.ok).toBe(true)
      if (allowed.ok) state = { count: allowed.count, lastAt: now, day: today }
    }
    expect(visitDecision(state, now + 1000, today, USERNAME_WAITS_MS)).toEqual({
      ok: false,
      waitMs: 0,
      tomorrow: true
    })
  })

  it('验证码：第一次后等1分钟，第二次后等5分钟，当天不能再要', () => {
    expect(SMS_WAITS_MS).toEqual([0, 60_000, 300_000])
    let state = null as { count: number; lastAt: number; day: string } | null
    const first = visitDecision(state, 0, today, SMS_WAITS_MS)
    expect(first.ok).toBe(true)
    if (!first.ok) return
    state = { count: first.count, lastAt: 0, day: today }
    expect(visitDecision(state, 59_000, today, SMS_WAITS_MS).ok).toBe(false)
    const second = visitDecision(state, 60_000, today, SMS_WAITS_MS)
    expect(second.ok).toBe(true)
    if (!second.ok) return
    state = { count: second.count, lastAt: 60_000, day: today }
    expect(visitDecision(state, 60_000 + 299_000, today, SMS_WAITS_MS).ok).toBe(false)
    const third = visitDecision(state, 60_000 + 300_000, today, SMS_WAITS_MS)
    expect(third.ok).toBe(true)
    if (!third.ok) return
    state = { count: third.count, lastAt: 360_000, day: today }
    expect(visitDecision(state, 360_000 + 60_000, today, SMS_WAITS_MS).tomorrow).toBe(true)
  })

  it('第二天从头算', () => {
    const state = { count: 5, lastAt: 0, day: '2026-12-13' }
    const next = visitDecision(state, 0, '2026-12-14', USERNAME_WAITS_MS)
    expect(next).toEqual({ ok: true, count: 1 })
  })
})
