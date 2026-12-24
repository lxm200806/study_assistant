import type { PlanActivation } from '../entitlements/entitlement.service'
import {
  CLASS_CAPACITY_KIND,
  CLASS_VIP_CODE_KIND,
  classVipCodeTypeFromPlan,
  parseClassCapacityMembers,
  parseClassVipCodePlan
} from './class-packages'

export interface BillingPlanLike {
  code: string
  name: string
  kind: string
  subject: string
  groupKey: string | null
  days: number
  priceCents: number
  creditAmount: number
  permissions: Array<{
    permissionKey: string
    limitValue: number | null
    period: string | null
  }>
}

export interface OrderPlanLike {
  plan: BillingPlanLike
  planSnapshot: unknown
}

/** 套餐行 → 授权快照（下单时写入 planSnapshot，避免后续改价/改权限影响历史订单）。 */
export function planToActivation(plan: BillingPlanLike): PlanActivation {
  return {
    code: plan.code,
    name: plan.name,
    kind: plan.kind,
    subject: plan.subject,
    groupKey: plan.groupKey,
    days: plan.days,
    priceCents: plan.priceCents,
    creditAmount: plan.creditAmount,
    permissions: plan.permissions.map(permission => ({
      permissionKey: permission.permissionKey,
      limitValue: permission.limitValue,
      period: permission.period
    }))
  }
}

/** 优先使用订单下单时的套餐快照；快照缺失或不完整时回退当前套餐行。 */
export function activationForOrder(order: OrderPlanLike): PlanActivation {
  const fallback = planToActivation(order.plan)
  const snapshot = order.planSnapshot as unknown
  if (!snapshot || typeof snapshot !== 'object') return fallback

  const data = snapshot as Record<string, unknown>
  if (typeof data.code !== 'string' || !Array.isArray(data.permissions)) return fallback

  const permissions = data.permissions
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    .map(item => ({
      permissionKey: String(item.permissionKey || ''),
      limitValue: typeof item.limitValue === 'number' ? item.limitValue : null,
      period: typeof item.period === 'string' ? item.period : null
    }))
    .filter(item => item.permissionKey)

  if (!permissions.length) return fallback

  return {
    code: String(data.code),
    name: typeof data.name === 'string' ? data.name : fallback.name,
    kind: typeof data.kind === 'string' ? data.kind : fallback.kind,
    subject: typeof data.subject === 'string' ? data.subject : fallback.subject,
    groupKey: typeof data.groupKey === 'string' ? data.groupKey : null,
    days: typeof data.days === 'number' ? data.days : fallback.days,
    priceCents: typeof data.priceCents === 'number' ? data.priceCents : fallback.priceCents,
    creditAmount:
      typeof data.creditAmount === 'number' ? data.creditAmount : fallback.creditAmount,
    permissions
  }
}

export interface BillingOrderLine {
  isCapacityPlan: boolean
  isVipCodePlan: boolean
  /** 班级 VIP 激活码份数；非激活码套餐为 null。 */
  classVipQuantity: number | null
}

/**
 * 班级套餐识别与数量校验：
 * - 团购包：份数由套餐固定，不支持改数量；
 * - 旧版单人激活码：1–1000 的整数（缺省 1）；
 * - 班级扩容：只能买 1 份；普通套餐忽略 quantity。
 */
export function resolveBillingOrderLine(
  plan: { code: string; kind: string },
  quantity?: number
): BillingOrderLine {
  const capacityMembers = parseClassCapacityMembers(plan.code)
  const isCapacityPlan = plan.kind === CLASS_CAPACITY_KIND || capacityMembers != null
  const vipCodeType = classVipCodeTypeFromPlan(plan.code)
  const vipCodePlan = parseClassVipCodePlan(plan.code)
  const isVipCodePlan = plan.kind === CLASS_VIP_CODE_KIND || vipCodeType != null

  let classVipQuantity: number | null = null
  if (isVipCodePlan) {
    if (vipCodePlan != null) {
      // 团购包：人数由套餐固定（不支持单个购买，也不能改数量）
      if (quantity != null && Math.trunc(quantity) !== vipCodePlan.quantity) {
        throw new Error('INVALID_QUANTITY')
      }
      classVipQuantity = vipCodePlan.quantity
    } else {
      // 兼容旧版单人激活码套餐（已停用，仅兜底）
      const qty = quantity == null ? 1 : Math.trunc(quantity)
      if (!Number.isInteger(qty) || qty < 1 || qty > 1000) throw new Error('INVALID_QUANTITY')
      classVipQuantity = qty
    }
  } else if (isCapacityPlan) {
    if (quantity != null && quantity !== 1) throw new Error('INVALID_QUANTITY')
  }

  return { isCapacityPlan, isVipCodePlan, classVipQuantity }
}

/** 订单金额：团购包使用套餐总价；旧版按份数；其余按 1 份。 */
export function billingOrderAmountCents(
  planCode: string,
  priceCents: number,
  classVipQuantity: number | null
): number {
  const vipCodePlan = parseClassVipCodePlan(planCode)
  return priceCents * (vipCodePlan != null ? 1 : (classVipQuantity ?? 1))
}

export interface RefundRequestLike {
  /** 留空表示退剩余可退金额；支持部分退款 */
  amountCents?: number
  reason?: string
}

export interface RefundOrderAmountLike {
  amountCents: number
  refundedCents: number
}

/** 计算并校验退款金额，同时裁剪原因；金额非法或超退时抛错。 */
export function resolveRefundRequest(
  order: RefundOrderAmountLike,
  input: RefundRequestLike = {}
): { amountCents: number; reason: string } {
  const remaining = order.amountCents - order.refundedCents
  const amountCents =
    input.amountCents == null ? remaining : Math.floor(Number(input.amountCents))
  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    throw new Error('INVALID_REFUND_AMOUNT')
  }
  if (amountCents > remaining) throw new Error('REFUND_AMOUNT_EXCEEDED')
  return {
    amountCents,
    reason: String(input.reason || '').trim().slice(0, 200)
  }
}
