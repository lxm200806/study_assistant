import { describe, expect, it } from 'vitest'
import {
  applyDailyGrant,
  applyGuestGrant,
  applyPenalty,
  planDailyGrant,
  spellingShouldCharge
} from './zhidou-logic'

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

describe('planDailyGrant', () => {
  const base = {
    balance: 0,
    grantedOn: '',
    today: '2026-12-18',
    isGuest: false,
    isMember: false,
    inClass: false,
    classDailyZhidou: 200
  }

  it('会员不发放每日知豆', () => {
    expect(planDailyGrant({ ...base, isMember: true })).toMatchObject({
      granted: false,
      balance: 0,
      amount: 0,
      classBonus: 0
    })
  })

  it('班级非会员每天发基础 50 + 班级加成（不叠加）', () => {
    const plan = planDailyGrant({ ...base, inClass: true })
    expect(plan).toMatchObject({ granted: true, balance: 250, amount: 250, classBonus: 200 })
    expect(planDailyGrant({ ...base, balance: 250, grantedOn: '2026-12-18', inClass: true }).granted).toBe(false)
  })

  it('游客在班级里也按每日班级规则发放', () => {
    const plan = planDailyGrant({ ...base, isGuest: true, inClass: true, grantedOn: 'guest' })
    expect(plan).toMatchObject({ granted: true, balance: 250, classBonus: 200 })
    expect(plan.grantedOn).toBe('2026-12-18')
  })

  it('不在班级的游客只领一次，普通账号每天 50', () => {
    expect(planDailyGrant({ ...base, isGuest: true })).toMatchObject({ granted: true, balance: 50, classBonus: 0 })
    expect(planDailyGrant({ ...base, isGuest: true, grantedOn: 'guest' }).granted).toBe(false)
    expect(planDailyGrant(base)).toMatchObject({ granted: true, balance: 50, classBonus: 0 })
  })
})
