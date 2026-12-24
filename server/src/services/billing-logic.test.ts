import { describe, expect, it } from 'vitest'
import {
  activationForOrder,
  billingOrderAmountCents,
  planToActivation,
  resolveBillingOrderLine,
  resolveRefundRequest,
  type BillingPlanLike
} from './billing-logic'

function plan(overrides: Partial<BillingPlanLike> = {}): BillingPlanLike {
  return {
    code: 'english_core_month',
    name: '英语核心月卡',
    kind: 'english_core',
    subject: 'english',
    groupKey: null,
    days: 30,
    priceCents: 3900,
    creditAmount: 0,
    permissions: [{ permissionKey: 'english.books.all', limitValue: null, period: null }],
    ...overrides
  }
}

describe('billing logic', () => {
  it('maps a plan row to an activation snapshot copy', () => {
    const source = plan({
      groupKey: 'g1',
      creditAmount: 50,
      permissions: [
        { permissionKey: 'english.books.all', limitValue: null, period: null },
        { permissionKey: 'ai.chat.text', limitValue: 100, period: 'month' }
      ]
    })
    const activation = planToActivation(source)
    expect(activation).toEqual({
      code: 'english_core_month',
      name: '英语核心月卡',
      kind: 'english_core',
      subject: 'english',
      groupKey: 'g1',
      days: 30,
      priceCents: 3900,
      creditAmount: 50,
      permissions: [
        { permissionKey: 'english.books.all', limitValue: null, period: null },
        { permissionKey: 'ai.chat.text', limitValue: 100, period: 'month' }
      ]
    })
    expect(activation.permissions).not.toBe(source.permissions)
  })

  it('falls back to the live plan when the order snapshot is missing or invalid', () => {
    const base = plan()
    expect(activationForOrder({ plan: base, planSnapshot: null })).toEqual(planToActivation(base))
    expect(activationForOrder({ plan: base, planSnapshot: 'bad' })).toEqual(planToActivation(base))
    expect(activationForOrder({ plan: base, planSnapshot: { permissions: [] } })).toEqual(
      planToActivation(base)
    )
    expect(
      activationForOrder({
        plan: base,
        planSnapshot: { code: 'snap', permissions: [{ permissionKey: '' }, null, 'x'] }
      })
    ).toEqual(planToActivation(base))
  })

  it('prefers a valid order snapshot and fills missing fields from the plan', () => {
    const base = plan()
    const full = activationForOrder({
      plan: base,
      planSnapshot: {
        code: 'old_plan',
        name: '旧套餐',
        kind: 'old_kind',
        subject: 'english',
        groupKey: 'g1',
        days: 365,
        priceCents: 9900,
        creditAmount: 100,
        permissions: [{ permissionKey: 'english.books.all', limitValue: 1, period: 'year' }]
      }
    })
    expect(full).toEqual({
      code: 'old_plan',
      name: '旧套餐',
      kind: 'old_kind',
      subject: 'english',
      groupKey: 'g1',
      days: 365,
      priceCents: 9900,
      creditAmount: 100,
      permissions: [{ permissionKey: 'english.books.all', limitValue: 1, period: 'year' }]
    })

    const partial = activationForOrder({
      plan: base,
      planSnapshot: {
        code: 'snap',
        permissions: [{ permissionKey: 'english.typing', limitValue: 'bad', period: 5 }]
      }
    })
    expect(partial).toEqual({
      code: 'snap',
      name: base.name,
      kind: base.kind,
      subject: base.subject,
      groupKey: null,
      days: base.days,
      priceCents: base.priceCents,
      creditAmount: base.creditAmount,
      permissions: [{ permissionKey: 'english.typing', limitValue: null, period: null }]
    })
  })

  it('classifies class plans and validates quantities', () => {
    expect(resolveBillingOrderLine({ code: 'english_core_month', kind: 'english_core' }, 10)).toEqual({
      isCapacityPlan: false,
      isVipCodePlan: false,
      classVipQuantity: null
    })

    expect(resolveBillingOrderLine({ code: 'wide_plan', kind: 'class_capacity' }, 1)).toEqual({
      isCapacityPlan: true,
      isVipCodePlan: false,
      classVipQuantity: null
    })
    expect(resolveBillingOrderLine({ code: 'class_capacity_50', kind: 'other' })).toMatchObject({
      isCapacityPlan: true,
      isVipCodePlan: false
    })
    expect(() => resolveBillingOrderLine({ code: 'wide_plan', kind: 'class_capacity' }, 2)).toThrow(
      'INVALID_QUANTITY'
    )

    expect(resolveBillingOrderLine({ code: 'class_vip_code_month_10', kind: 'class_vip_code' })).toEqual({
      isCapacityPlan: false,
      isVipCodePlan: true,
      classVipQuantity: 10
    })
    expect(
      resolveBillingOrderLine({ code: 'class_vip_code_year_30', kind: 'other' }, 30)
    ).toMatchObject({ isVipCodePlan: true, classVipQuantity: 30 })
    expect(() =>
      resolveBillingOrderLine({ code: 'class_vip_code_month_10', kind: 'class_vip_code' }, 9)
    ).toThrow('INVALID_QUANTITY')

    // 旧版单人激活码套餐：缺省 1，允许 1–1000 的整数
    expect(resolveBillingOrderLine({ code: 'class_vip_code_month', kind: 'class_vip_code' })).toMatchObject({
      isVipCodePlan: true,
      classVipQuantity: 1
    })
    expect(
      resolveBillingOrderLine({ code: 'class_vip_code_year', kind: 'other' }, 3.9)
    ).toMatchObject({ isVipCodePlan: true, classVipQuantity: 3 })
    expect(
      resolveBillingOrderLine({ code: 'class_vip_code_month', kind: 'class_vip_code' }, 1000)
    ).toMatchObject({ classVipQuantity: 1000 })
    expect(() =>
      resolveBillingOrderLine({ code: 'class_vip_code_month', kind: 'class_vip_code' }, 1001)
    ).toThrow('INVALID_QUANTITY')
    expect(() =>
      resolveBillingOrderLine({ code: 'class_vip_code_month', kind: 'class_vip_code' }, 0)
    ).toThrow('INVALID_QUANTITY')
    expect(() =>
      resolveBillingOrderLine({ code: 'class_vip_code_month', kind: 'class_vip_code' }, Number.NaN)
    ).toThrow('INVALID_QUANTITY')
  })

  it('computes order amount from plan type and quantity', () => {
    expect(billingOrderAmountCents('class_vip_code_month_10', 6930, 10)).toBe(6930)
    expect(billingOrderAmountCents('class_vip_code_month', 990, 3)).toBe(2970)
    expect(billingOrderAmountCents('english_core_month', 3900, null)).toBe(3900)
  })

  it('resolves and validates refund requests', () => {
    expect(resolveRefundRequest({ amountCents: 1000, refundedCents: 300 })).toEqual({
      amountCents: 700,
      reason: ''
    })
    const partial = resolveRefundRequest(
      { amountCents: 1000, refundedCents: 300 },
      { amountCents: 200.9, reason: `  ${'x'.repeat(300)}  ` }
    )
    expect(partial.amountCents).toBe(200)
    expect(partial.reason).toHaveLength(200)

    expect(() =>
      resolveRefundRequest({ amountCents: 1000, refundedCents: 300 }, { amountCents: 701 })
    ).toThrow('REFUND_AMOUNT_EXCEEDED')
    expect(() =>
      resolveRefundRequest({ amountCents: 1000, refundedCents: 300 }, { amountCents: 0 })
    ).toThrow('INVALID_REFUND_AMOUNT')
    expect(() =>
      resolveRefundRequest({ amountCents: 1000, refundedCents: 300 }, { amountCents: -5 })
    ).toThrow('INVALID_REFUND_AMOUNT')
    expect(() =>
      resolveRefundRequest({ amountCents: 1000, refundedCents: 300 }, { amountCents: Number.NaN })
    ).toThrow('INVALID_REFUND_AMOUNT')
    expect(() =>
      resolveRefundRequest({ amountCents: 1000, refundedCents: 300 }, { amountCents: Infinity })
    ).toThrow('INVALID_REFUND_AMOUNT')
    expect(() => resolveRefundRequest({ amountCents: 1000, refundedCents: 1000 })).toThrow(
      'INVALID_REFUND_AMOUNT'
    )
  })
})
