import { describe, expect, it } from 'vitest'
import { generateClassCode, extendVipExpiry, isVipActive, normalizeClassCode } from './class-logic'
import {
  CLASS_CAPACITY_TIERS,
  classCapacityPlanCode,
  classVipCodePlanCode,
  classVipCodeTypeFromPlan,
  parseClassCapacityMembers,
  parseClassVipCodePlan
} from './class-packages'

describe('class logic', () => {
  it('生成指定长度且不含易混淆字符的编码', () => {
    const code = generateClassCode(6, new Uint8Array([0, 1, 2, 3, 4, 5]))
    expect(code).toHaveLength(6)
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]+$/)
    expect(normalizeClassCode(' ab12cd ')).toBe('AB12CD')
  })

  it('VIP 到期时间：未到期续期累加，已到期从当前时间起算', () => {
    const now = new Date('2026-12-18T00:00:00Z')
    const future = new Date('2026-12-28T00:00:00Z')
    expect(isVipActive(future, now)).toBe(true)
    expect(isVipActive(now, now)).toBe(false)
    expect(isVipActive(null, now)).toBe(false)
    expect(extendVipExpiry(future, 30, now).toISOString()).toBe('2027-01-27T00:00:00.000Z')
    expect(extendVipExpiry(new Date('2026-12-01T00:00:00Z'), 30, now).toISOString()).toBe(
      '2027-01-17T00:00:00.000Z'
    )
    expect(extendVipExpiry(null, 7, now).toISOString()).toBe('2026-12-25T00:00:00.000Z')
  })

  it('扩容套餐编码与档位解析', () => {
    expect(CLASS_CAPACITY_TIERS).toEqual([50, 100, 200, 500, 1000])
    expect(classCapacityPlanCode(500)).toBe('class_capacity_500')
    expect(parseClassCapacityMembers('class_capacity_500')).toBe(500)
    expect(parseClassCapacityMembers('class_capacity_50')).toBe(50)
    expect(parseClassCapacityMembers('class_capacity_2000')).toBe(2000)
    expect(parseClassCapacityMembers('english_core_month')).toBeNull()
    expect(parseClassCapacityMembers('class_capacity_abc')).toBeNull()
    expect(classVipCodeTypeFromPlan('class_vip_code_month')).toBe('month')
    expect(classVipCodeTypeFromPlan('class_vip_code_year')).toBe('year')
    expect(classVipCodeTypeFromPlan('class_capacity_100')).toBeNull()
  })

  it('班级VIP团购包编码与单人购买拦截', () => {
    expect(classVipCodePlanCode('month', 10)).toBe('class_vip_code_month_10')
    expect(classVipCodePlanCode('year', 30)).toBe('class_vip_code_year_30')
    expect(parseClassVipCodePlan('class_vip_code_month_10')).toEqual({ type: 'month', quantity: 10 })
    expect(parseClassVipCodePlan('class_vip_code_year_50')).toEqual({ type: 'year', quantity: 50 })
    expect(parseClassVipCodePlan('class_vip_code_month_1')).toBeNull()
    expect(parseClassVipCodePlan('class_vip_code_month')).toBeNull()
    expect(classVipCodeTypeFromPlan('class_vip_code_month_10')).toBe('month')
    expect(classVipCodeTypeFromPlan('class_vip_code_year_30')).toBe('year')
  })
})
