import { describe, expect, it } from 'vitest'
import { applyDailyGrant, applyGuestGrant, applyPenalty, spellingShouldCharge } from './zhidou-logic'

describe('zhidou', () => {
  it('每天只送一次', () => {
    expect(applyDailyGrant(10, '', '2026-12-13')).toEqual({ balance: 60, grantedOn: '2026-12-13', granted: true })
    expect(applyDailyGrant(60, '2026-12-13', '2026-12-13').granted).toBe(false)
  })

  it('游客只领一次', () => {
    expect(applyGuestGrant(0, '')).toEqual({ balance: 50, grantedOn: 'guest', granted: true })
    expect(applyGuestGrant(50, 'guest').granted).toBe(false)
  })

  it('扣到 0 为止', () => {
    expect(applyPenalty(30)).toBe(20)
    expect(applyPenalty(5)).toBe(0)
    expect(applyPenalty(0)).toBe(0)
  })

  it('只有默写和听写答错才扣', () => {
    expect(spellingShouldCharge('follow', true)).toBe(false)
    expect(spellingShouldCharge('self', true)).toBe(false)
    expect(spellingShouldCharge('recall', true)).toBe(true)
    expect(spellingShouldCharge('dictation', true)).toBe(true)
    expect(spellingShouldCharge('dictation', false)).toBe(false)
  })
})
