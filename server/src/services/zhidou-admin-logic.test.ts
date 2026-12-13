import { describe, expect, it } from 'vitest'
import { planZhidouAdjust } from './zhidou-admin-logic'

describe('管理员调整知豆', () => {
  it('活动赠送增加余额', () => {
    expect(planZhidouAdjust(10, 20, 'gift')).toEqual({ delta: 20, balanceAfter: 30, reason: 'gift' })
  })

  it('消耗和扣除减少余额，扣到 0 可以', () => {
    expect(planZhidouAdjust(40, 10, 'consume')).toEqual({ delta: -10, balanceAfter: 30, reason: 'consume' })
    expect(planZhidouAdjust(10, 10, 'deduct')).toEqual({ delta: -10, balanceAfter: 0, reason: 'deduct' })
  })

  it('不能扣成负数', () => {
    expect(() => planZhidouAdjust(5, 10, 'deduct')).toThrow('ZHI_DOU_NOT_ENOUGH')
  })

  it('没有登记过的原因或数量不对就拒绝', () => {
    expect(() => planZhidouAdjust(5, 10, 'manual')).toThrow('INVALID_REASON')
    expect(() => planZhidouAdjust(5, 0, 'gift')).toThrow('INVALID_AMOUNT')
    expect(() => planZhidouAdjust(5, 1.5, 'gift')).toThrow('INVALID_AMOUNT')
  })
})
