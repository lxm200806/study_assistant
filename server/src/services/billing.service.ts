import { invalidateAccountRuntime } from './account-runtime.service'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import prisma from '../prisma/client'
import { isProduction } from '../config/env'
import { seedEntitlementCatalogOnce } from '../entitlements/seed'
import {
  activatePlanInTx,
  addCreditsInTx,
  invalidatePermissionCache
} from '../entitlements/entitlement.service'
import { TtlCache } from '../utils/ttl-cache'
import { ensureClassCapacityPlans } from './class-capacity-plans.service'
import {
  CLASS_CAPACITY_KIND,
  CLASS_VIP_CODE_KIND,
  classVipCodeTypeFromPlan,
  parseClassCapacityMembers,
  parseClassVipCodePlan
} from './class-packages'

import {
  WechatPayError,
  getWechatMiniProgramAppId,
  getWechatPayClient,
  isWechatPayConfigured,
  type WechatNotifyResult,
  type WechatPayChannel,
  type WechatPayClient,
  type WechatPaymentResult
} from './wechat-pay.service'
import { getWechatOAuthConfig } from './wechat-oauth.service'
import { notifyAdminQuiet } from './admin-alert.service'
import {
  activationForOrder,
  billingOrderAmountCents,
  planToActivation,
  resolveBillingOrderLine,
  resolveRefundRequest
} from './billing-logic'

type OrderWithPlan = Prisma.PaymentOrderGetPayload<{
  include: { plan: { include: { permissions: true } } }
}>

type RefundWithOrder = Prisma.PaymentRefundGetPayload<{
  include: { order: { include: { plan: true } } }
}>

/** 微信/本地 pending 订单复用窗口；微信预支付默认也是 2 小时。 */
const PAY_TTL_MS = 2 * 60 * 60 * 1000

/** 英语全科权限；退款撤销后用它判断是否需要回退兼容字段 User.plan。 */
const FULL_BOOK_PERMISSION = 'english.books.all'

/** 微信 out_trade_no / out_refund_no 上限分别为 32/64 位，UUID 去掉连字符刚好 32 位。 */
function randomWechatNo(): string {
  return randomUUID().replace(/-/g, '')
}

export interface RefundOrderInput {
  /** 留空表示退剩余可退金额；支持部分退款 */
  amountCents?: number
  reason?: string
}

let billingCatalogReady: Promise<void> | null = null

export async function ensureBillingPlans(): Promise<void> {
  await ensureBillingPlansOnce()
}

export function ensureBillingPlansOnce(): Promise<void> {
  if (!billingCatalogReady) {
    billingCatalogReady = (async () => {
      await seedEntitlementCatalogOnce()
      await ensureClassCapacityPlans()
    })().catch(error => {
      billingCatalogReady = null
      throw error
    })
  }
  return billingCatalogReady
}

type BillingPlanRow = Prisma.MembershipPlanGetPayload<{ include: { permissions: true } }>

const billingPlansCache = new TtlCache<string, BillingPlanRow[]>(60_000)

export function clearBillingPlansCache(): void {
  billingPlansCache.clear()
}

export async function listBillingPlans() {
  await ensureBillingPlansOnce()
  const cached = billingPlansCache.get('active')
  if (cached) return cached
  const plans = await prisma.membershipPlan.findMany({
    // 班级扩容/激活码额度套餐走 /api/class/*，不混在会员套餐列表里
    where: {
      active: true,
      kind: { notIn: ['free', CLASS_CAPACITY_KIND, CLASS_VIP_CODE_KIND] }
    },
    orderBy: [{ subject: 'asc' }, { sortOrder: 'asc' }, { priceCents: 'asc' }],
    include: { permissions: { orderBy: { permissionKey: 'asc' } } }
  })
  billingPlansCache.set('active', plans)
  return plans
}

/**
 * 支持 mock（本地/演示）与 wechat（网页版微信支付）。
 * 生产环境默认禁用 mock；微信支付必须配置完整商户参数。
 */
export function resolvePaymentProvider(): string {
  const provider = (process.env.PAYMENT_PROVIDER || 'mock').trim().toLowerCase()
  if (provider === 'wechat') {
    if (!isWechatPayConfigured()) {
      throw new Error('WECHAT_PAY_NOT_CONFIGURED')
    }
    return provider
  }
  if (provider !== 'mock') {
    throw new Error('PAYMENT_PROVIDER_NOT_CONFIGURED')
  }
  const allowMockInProduction = (process.env.ALLOW_MOCK_PAYMENT || '').trim().toLowerCase() === 'true'
  if (isProduction() && !allowMockInProduction) {
    throw new Error('PAYMENT_PROVIDER_NOT_CONFIGURED')
  }
  return provider
}

export async function createPaymentOrder(
  userId: string,
  planCode: string,
  groupId?: string,
  quantity?: number
) {
  const provider = resolvePaymentProvider()
  const plan = await prisma.membershipPlan.findFirst({
    where: { code: planCode, active: true },
    include: { permissions: true }
  })
  if (!plan) throw new Error('PLAN_NOT_FOUND')
  if (plan.kind === 'free' || plan.priceCents <= 0) {
    throw new Error('PLAN_NOT_PURCHASABLE')
  }

  // 班级扩容/激活码额度套餐必须指定自己的班级群；普通会员套餐不带 groupId。
  let classGroupId: string | null = null
  const { isCapacityPlan, isVipCodePlan, classVipQuantity } = resolveBillingOrderLine(plan, quantity)
  if (isCapacityPlan || isVipCodePlan) {
    const targetId = (groupId || '').trim()
    if (targetId.length === 0) throw new Error('CLASS_GROUP_REQUIRED')
    const group = await prisma.classGroup.findUnique({
      where: { id: targetId },
      select: { id: true, ownerId: true }
    })
    if (!group) throw new Error('CLASS_GROUP_NOT_FOUND')
    if (group.ownerId !== userId) throw new Error('CLASS_GROUP_FORBIDDEN')
    classGroupId = group.id
    if (isCapacityPlan && !isVipCodePlan) {
      // 每个班级每个档位只能购买一次（全额退款后可再次购买）
      const purchased = await prisma.paymentOrder.findMany({
        where: { classGroupId, planCode: plan.code, status: 'paid' },
        select: { amountCents: true, refundedCents: true }
      })
      if (purchased.some(order => order.refundedCents < order.amountCents)) {
        throw new Error('CLASS_CAPACITY_ALREADY_PURCHASED')
      }
    }
  }

  const now = new Date()
  // 过期 pending 单不再复用，顺手落库为 closed；微信侧订单默认 2 小时后也会失效。
  await prisma.paymentOrder.updateMany({
    where: {
      userId,
      planCode: plan.code,
      provider,
      classGroupId,
      classVipQuantity,
      status: 'pending',
      payExpiresAt: { not: null, lte: now }
    },
    data: { status: 'closed', closedAt: now }
  })

  const existing = await prisma.paymentOrder.findFirst({
    where: {
      userId,
      planCode: plan.code,
      provider,
      classGroupId,
      classVipQuantity,
      status: 'pending',
      OR: [{ payExpiresAt: null }, { payExpiresAt: { gt: now } }]
    },
    orderBy: { createdAt: 'desc' }
  })
  if (existing) return existing

  return prisma.paymentOrder.create({
    data: {
      userId,
      planCode: plan.code,
      classGroupId,
      classVipQuantity,
      amountCents: billingOrderAmountCents(plan.code, plan.priceCents, classVipQuantity),
      provider,
      outTradeNo: provider === 'wechat' ? randomWechatNo() : null,
      payExpiresAt: new Date(now.getTime() + PAY_TTL_MS),
      planSnapshot: planToActivation(plan) as unknown as Prisma.InputJsonValue
    }
  })
}

/**
 * 网页版微信支付：创建 Native（PC 扫码）、H5（手机浏览器跳转）或 JSAPI（微信内置浏览器）预支付单。
 */
export async function createWechatPayment(
  userId: string,
  orderId: string,
  channel: WechatPayChannel,
  clientIp?: string
): Promise<WechatPaymentResult> {
  if (resolvePaymentProvider() !== 'wechat') {
    throw new Error('WECHAT_PAY_NOT_ENABLED')
  }
  const order = await findOrderWithPlan(orderId, userId)
  if (!order) throw new Error('ORDER_NOT_FOUND')
  if (order.status === 'paid') throw new Error('ORDER_ALREADY_PAID')
  if (order.status !== 'pending') throw new Error('ORDER_NOT_PAYABLE')
  if (order.payExpiresAt && order.payExpiresAt <= new Date()) {
    throw new Error('ORDER_EXPIRED')
  }
  if (order.provider !== 'wechat') throw new Error('ORDER_NOT_WECHAT_PAY')

  const client = getWechatPayClient()
  const appid = order.payAppId || client.appid

  if (channel === 'jsapi') {
    // JSAPI 付款人 openid 必须来自与支付同一 appid 的公众号授权（只信任服务端登录态）
    const oaConfig = getWechatOAuthConfig('oa')
    if (!oaConfig || oaConfig.appid !== client.appid) {
      throw new Error('WECHAT_JSAPI_NOT_CONFIGURED')
    }
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { wxOaOpenId: true }
    })
    const openid = user?.wxOaOpenId?.trim() || ''
    if (!openid) throw new Error('WECHAT_OPENID_REQUIRED')
    if (
      order.channel === 'jsapi' &&
      order.payAppId === client.appid &&
      order.prepayId &&
      order.payerOpenId === openid
    ) {
      return {
        channel: 'jsapi',
        appid: client.appid,
        prepayId: order.prepayId,
        jsapi: client.createJsapiPayParams(order.prepayId)
      }
    }
    const outTradeNo = order.outTradeNo || order.id.replace(/-/g, '')
    const result = await client.createPayment({
      outTradeNo,
      amountCents: order.amountCents,
      channel: 'jsapi',
      clientIp,
      description: `知语-${order.plan.name}`.slice(0, 100),
      payerOpenid: openid
    })
    await prisma.paymentOrder.update({
      where: { id: order.id },
      data: {
        outTradeNo,
        channel: 'jsapi',
        payAppId: result.appid,
        prepayId: result.prepayId || null,
        payerOpenId: openid,
        codeUrl: null,
        h5Url: null,
        payExpiresAt: new Date(Date.now() + PAY_TTL_MS)
      }
    })
    return result
  }

  if (channel === 'miniprogram') {
    // 小程序支付复用 JSAPI 下单接口，但 appid 必须是小程序 AppID、openid 是小程序 openid
    const mpAppId = getWechatMiniProgramAppId()
    if (!mpAppId) throw new Error('WECHAT_MP_PAY_NOT_CONFIGURED')
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { wxOpenId: true }
    })
    const openid = user?.wxOpenId?.trim() || ''
    if (!openid) throw new Error('WECHAT_MP_OPENID_REQUIRED')
    if (
      order.channel === 'miniprogram' &&
      order.payAppId === mpAppId &&
      order.prepayId &&
      order.payerOpenId === openid
    ) {
      return {
        channel: 'miniprogram',
        appid: mpAppId,
        prepayId: order.prepayId,
        jsapi: client.createJsapiPayParams(order.prepayId, { appid: mpAppId })
      }
    }
    const outTradeNo = order.outTradeNo || order.id.replace(/-/g, '')
    const result = await client.createPayment({
      outTradeNo,
      amountCents: order.amountCents,
      channel: 'miniprogram',
      payAppId: mpAppId,
      clientIp,
      description: `知语-${order.plan.name}`.slice(0, 100),
      payerOpenid: openid
    })
    await prisma.paymentOrder.update({
      where: { id: order.id },
      data: {
        outTradeNo,
        channel: 'miniprogram',
        payAppId: result.appid,
        prepayId: result.prepayId || null,
        payerOpenId: openid,
        codeUrl: null,
        h5Url: null,
        payExpiresAt: new Date(Date.now() + PAY_TTL_MS)
      }
    })
    return result
  }

  if (order.channel === channel) {
    if (channel === 'native' && order.codeUrl) {
      return {
        channel: 'native',
        appid,
        prepayId: order.prepayId || '',
        codeUrl: order.codeUrl
      }
    }
    if (channel === 'h5' && order.h5Url) {
      return {
        channel: 'h5',
        appid,
        prepayId: order.prepayId || '',
        h5Url: order.h5Url
      }
    }
  }

  const outTradeNo = order.outTradeNo || order.id.replace(/-/g, '')
  const result = await client.createPayment({
    outTradeNo,
    amountCents: order.amountCents,
    channel,
    clientIp,
    description: `知语-${order.plan.name}`.slice(0, 100)
  })

  await prisma.paymentOrder.update({
    where: { id: order.id },
    data: {
      outTradeNo,
      channel: result.channel,
      payAppId: result.appid,
      prepayId: result.prepayId || null,
      payerOpenId: null,
      codeUrl: result.channel === 'native' ? result.codeUrl : null,
      h5Url: result.channel === 'h5' ? result.h5Url : null,
      payExpiresAt: new Date(Date.now() + PAY_TTL_MS)
    }
  })

  return result
}

/**
 * 查询订单。微信 pending 订单会同步查询微信支付状态，成功后落库并授权。
 */
export async function getPaymentOrder(userId: string, orderId: string): Promise<OrderWithPlan> {
  let order = await findOrderWithPlan(orderId, userId)
  if (!order) throw new Error('ORDER_NOT_FOUND')
  if (order.status !== 'pending') return order

  const expired = Boolean(order.payExpiresAt && order.payExpiresAt <= new Date())
  if (order.provider !== 'wechat' || !order.channel) {
    return expired ? markOrderClosed(orderId, userId, order) : order
  }

  try {
    const client = getWechatPayClient()
    const outTradeNo = order.outTradeNo || order.id.replace(/-/g, '')
    const result = await client.queryOrder(outTradeNo)
    if (result.tradeState === 'SUCCESS') {
      if (!result.mchid || result.mchid !== client.mchid) {
        throw new Error('WECHAT_PAY_MCHID_MISMATCH')
      }
      if (!result.appid || result.appid !== (order.payAppId || client.appid)) {
        throw new Error('WECHAT_PAY_APPID_MISMATCH')
      }
      if (result.outTradeNo && result.outTradeNo !== outTradeNo) {
        throw new Error('WECHAT_PAY_OUT_TRADE_NO_MISMATCH')
      }
      if (result.amountCents == null || result.amountCents !== order.amountCents) {
        throw new Error('WECHAT_PAY_AMOUNT_MISMATCH')
      }
      const paidAt = result.successTime ? new Date(result.successTime) : new Date()
      order = await fulfillPaymentOrder(order.id, {
        provider: 'wechat',
        providerOrderId: result.transactionId || order.id,
        amountCents: result.amountCents,
        paidAt,
        userId
      })
    } else if (
      ['CLOSED', 'REVOKED', 'PAYERROR'].includes(result.tradeState) ||
      (expired && result.tradeState === 'NOTPAY')
    ) {
      order = await markOrderClosed(orderId, userId, order)
    }
  } catch (error) {
    console.error('[billing] wechat order query failed:', (error as Error).message)
  }

  return order
}

/**
 * 微信支付回调：验签、解密、校验金额/商户号/appid，然后幂等授权。
 */
export async function handleWechatNotification(
  headers: Record<string, string | string[] | undefined>,
  rawBody: string
): Promise<{ handled: boolean; orderId?: string; refundId?: string }> {
  const client = getWechatPayClient()
  const notification = client.verifyNotification(headers, rawBody)

  if (notification.eventType.startsWith('REFUND.')) {
    return handleWechatRefundNotification(notification, client)
  }

  if (notification.eventType !== 'TRANSACTION.SUCCESS') {
    return { handled: false }
  }

  const resource = notification.resource
  if (resource.tradeState && resource.tradeState !== 'SUCCESS') {
    return { handled: false }
  }
  if (!resource.mchid || resource.mchid !== client.mchid) {
    throw new Error('WECHAT_PAY_MCHID_MISMATCH')
  }

  const outTradeNo = String(resource.outTradeNo || '')
  if (!outTradeNo) throw new Error('WECHAT_PAY_OUT_TRADE_NO_MISSING')
  const order = await prisma.paymentOrder.findFirst({
    where: {
      OR: [{ outTradeNo }, { id: outTradeNo }]
    },
    include: { plan: { include: { permissions: true } } }
  })
  if (!order) throw new Error('ORDER_NOT_FOUND')
  if (order.provider !== 'wechat') throw new Error('ORDER_NOT_WECHAT_PAY')
  // 小程序支付使用独立的 appid，按订单记录的 payAppId 校验（旧订单回退到网页支付 appid）
  if (!resource.appid || resource.appid !== (order.payAppId || client.appid)) {
    throw new Error('WECHAT_PAY_APPID_MISMATCH')
  }
  if (!Number.isFinite(resource.amountCents) || resource.amountCents !== order.amountCents) {
    throw new Error('WECHAT_PAY_AMOUNT_MISMATCH')
  }

  const paidAt = resource.successTime ? new Date(resource.successTime) : new Date()
  await fulfillPaymentOrder(order.id, {
    provider: 'wechat',
    providerOrderId: String(resource.transactionId || notification.id || order.id),
    amountCents: resource.amountCents,
    paidAt
  })

  return { handled: true, orderId: order.id }
}

async function handleWechatRefundNotification(
  notification: WechatNotifyResult,
  client: WechatPayClient
): Promise<{ handled: boolean; orderId?: string; refundId?: string }> {
  const resource = notification.resource
  if (!resource.mchid || resource.mchid !== client.mchid) {
    throw new Error('WECHAT_PAY_MCHID_MISMATCH')
  }

  const outRefundNo = String(resource.outRefundNo || '')
  if (!outRefundNo) throw new Error('WECHAT_PAY_OUT_REFUND_NO_MISSING')
  const refund = await prisma.paymentRefund.findUnique({
    where: { outRefundNo },
    include: { order: { include: { plan: true } } }
  })
  if (!refund) throw new Error('REFUND_NOT_FOUND')
  if (
    !Number.isFinite(resource.refundAmountCents) ||
    resource.refundAmountCents !== refund.amountCents
  ) {
    throw new Error('WECHAT_PAY_REFUND_AMOUNT_MISMATCH')
  }
  if (
    Number.isFinite(resource.totalAmountCents) &&
    resource.totalAmountCents !== refund.order.amountCents
  ) {
    throw new Error('WECHAT_PAY_AMOUNT_MISMATCH')
  }
  if (
    resource.outTradeNo &&
    refund.order.outTradeNo &&
    resource.outTradeNo !== refund.order.outTradeNo
  ) {
    throw new Error('WECHAT_PAY_OUT_TRADE_NO_MISMATCH')
  }

  if (resource.refundStatus === 'SUCCESS') {
    await applyRefundSuccess(refund.id, resource.refundId)
    return { handled: true, refundId: refund.id, orderId: refund.orderId }
  }
  if (resource.refundStatus === 'CLOSED' || resource.refundStatus === 'ABNORMAL') {
    await markRefundFailed(refund.id, resource.refundStatus)
    return { handled: true, refundId: refund.id, orderId: refund.orderId }
  }
  return { handled: false }
}

/**
 * 幂等落库退款成功。整单退完时撤销订阅/授权/点数，并回退兼容字段 User.plan。
 * refundedCents 在发起退款时已预占，这里不重复累加。
 */
async function applyRefundSuccess(refundId: string, providerRefundId?: string): Promise<void> {
  let revokedUserId: string | null = null
  let changed = false
  let changedAmountCents = 0
  await prisma.$transaction(async tx => {
    const refund = await tx.paymentRefund.findUnique({ where: { id: refundId } })
    if (!refund) throw new Error('REFUND_NOT_FOUND')
    if (refund.status === 'succeeded') return
    // ABNORMAL 退款可能经商户平台人工处理后补发 SUCCESS，允许从 failed 恢复并重新预占。
    if (refund.status !== 'processing' && refund.status !== 'failed') return

    const updated = await tx.paymentRefund.updateMany({
      where: { id: refundId, status: refund.status },
      data: {
        status: 'succeeded',
        providerRefundId: providerRefundId || refund.providerRefundId,
        succeededAt: new Date(),
        failureReason: ''
      }
    })
    if (updated.count === 0) return
    changed = true
    changedAmountCents = refund.amountCents
    if (refund.status === 'failed') {
      await tx.paymentOrder.updateMany({
        where: { id: refund.orderId },
        data: { refundedCents: { increment: refund.amountCents } }
      })
    }

    const order = await tx.paymentOrder.findUnique({ where: { id: refund.orderId } })
    if (!order) throw new Error('ORDER_NOT_FOUND')
    if (order.refundedCents >= order.amountCents) {
      await revokeOrderEntitlementsInTx(tx, order, refundId)
      revokedUserId = order.userId
    }
  })
  if (revokedUserId != null) {
    await invalidatePermissionCache(revokedUserId)
    await invalidateAccountRuntime(revokedUserId)
  }
  if (changed) {
    notifyAdminQuiet(
      '退款成功',
      [
        `退款单：${refundId}`,
        `金额：¥${(changedAmountCents / 100).toFixed(2)}`,
        `微信退款单号：${providerRefundId || '—'}`,
        `关联用户：${revokedUserId || '—'}`
      ],
      'info'
    )
  }
}

/**
 * 人工同步退款状态：向微信查询退款单并推进本地状态，用于处理长时间 processing 的异常退款。
 * 已成功的退款直接返回；mock / 非微信渠道没有可查询状态。
 */
export async function syncPaymentRefund(refundId: string): Promise<RefundWithOrder> {
  const refund = await prisma.paymentRefund.findUnique({
    where: { id: refundId },
    include: { order: true }
  })
  if (!refund) throw new Error('REFUND_NOT_FOUND')
  if (refund.status !== 'processing') return loadRefund(refundId)
  if (refund.provider !== 'wechat') return loadRefund(refundId)

  const client = getWechatPayClient()
  const result = await client.queryRefund(refund.outRefundNo)
  if (result.status === 'SUCCESS') {
    await applyRefundSuccess(refund.id, result.refundId || refund.providerRefundId || undefined)
  } else if (result.status === 'CLOSED' || result.status === 'ABNORMAL') {
    await markRefundFailed(refund.id, `WECHAT_REFUND_${result.status}`)
  } else if (result.refundId && result.refundId !== refund.providerRefundId) {
    await prisma.paymentRefund.update({
      where: { id: refund.id },
      data: { providerRefundId: result.refundId }
    })
  }
  return loadRefund(refundId)
}

async function markRefundFailed(refundId: string, reason: string): Promise<void> {
  let changed = false
  let failedAmountCents = 0
  await prisma.$transaction(async tx => {
    const refund = await tx.paymentRefund.findUnique({ where: { id: refundId } })
    if (!refund || refund.status !== 'processing') return

    const updated = await tx.paymentRefund.updateMany({
      where: { id: refundId, status: 'processing' },
      data: { status: 'failed', failureReason: reason.slice(0, 200) }
    })
    if (updated.count === 0) return
    changed = true
    failedAmountCents = refund.amountCents

    await tx.paymentOrder.updateMany({
      where: { id: refund.orderId, refundedCents: { gte: refund.amountCents } },
      data: { refundedCents: { decrement: refund.amountCents } }
    })
  })
  if (changed) {
    notifyAdminQuiet(
      '退款失败',
      [`退款单：${refundId}`, `金额：¥${(failedAmountCents / 100).toFixed(2)}`, `原因：${reason}`],
      'error'
    )
  }
}

/**
 * 整单退款后撤销该订单带来的权益。
 * 订阅按 orderId 关联，授权按 subscription.id 清理；点数套餐扣回已发放点数。
 */
async function revokeOrderEntitlementsInTx(
  tx: Prisma.TransactionClient,
  order: {
    id: string
    userId: string
    planCode?: string
    classGroupId?: string | null
    classVipQuantity?: number | null
  },
  refundId: string
): Promise<void> {
  const now = new Date()
  // 班级扩容/激活码额度订单整单退款：回收对应名额或额度。
  if (order.planCode && order.classGroupId) {
    const vipCodeType = classVipCodeTypeFromPlan(order.planCode)
    if (vipCodeType != null) {
      const group = await tx.classGroup.findUnique({
        where: { id: order.classGroupId },
        select: { id: true, vipMonthQuota: true, vipYearQuota: true }
      })
      if (group) {
        const quantity =
          order.classVipQuantity ?? parseClassVipCodePlan(order.planCode)?.quantity ?? 1
        if (vipCodeType === 'month') {
          const next = Math.max(0, group.vipMonthQuota - quantity)
          if (next !== group.vipMonthQuota) {
            await tx.classGroup.update({
              where: { id: group.id },
              data: { vipMonthQuota: next }
            })
          }
        } else {
          const next = Math.max(0, group.vipYearQuota - quantity)
          if (next !== group.vipYearQuota) {
            await tx.classGroup.update({
              where: { id: group.id },
              data: { vipYearQuota: next }
            })
          }
        }
      }
    } else {
      const members = parseClassCapacityMembers(order.planCode)
      if (members != null) {
        const group = await tx.classGroup.findUnique({
          where: { id: order.classGroupId },
          select: { id: true, capacity: true }
        })
        if (group) {
          const activeCount = await tx.classMember.count({
            where: { groupId: group.id, removedAt: null }
          })
          const nextCapacity = Math.max(activeCount, group.capacity - members)
          if (nextCapacity !== group.capacity) {
            await tx.classGroup.update({
              where: { id: group.id },
              data: { capacity: nextCapacity }
            })
          }
        }
      }
    }
  }
  const subscriptions = await tx.subscription.findMany({
    where: { orderId: order.id, status: 'active' },
    select: { id: true }
  })
  if (subscriptions.length > 0) {
    const subscriptionIds = subscriptions.map(item => item.id)
    await tx.entitlementGrant.deleteMany({
      where: { accountId: order.userId, sourceId: { in: subscriptionIds } }
    })
    await tx.subscription.updateMany({
      where: { id: { in: subscriptionIds }, status: 'active' },
      data: { status: 'canceled' }
    })
  }

  await tx.entitlementGrant.deleteMany({
    where: { accountId: order.userId, sourceType: 'credit', sourceId: order.id }
  })
  const granted = await tx.creditLedger.aggregate({
    where: { accountId: order.userId, refId: order.id, reason: 'grant' },
    _sum: { delta: true }
  })
  const grantedTotal = granted._sum.delta || 0
  if (grantedTotal > 0) {
    const wallet = await tx.creditWallet.findUnique({ where: { accountId: order.userId } })
    const clawback = Math.min(grantedTotal, Math.max(0, wallet?.balance || 0))
    if (clawback > 0) {
      await addCreditsInTx(tx, order.userId, -clawback, 'refund', order.id, { refundId })
    }
  }

  // 旧字段 User.plan/planExpiresAt 只是兼容镜像，按剩余英语全科授权回写。
  const remaining = await tx.entitlementGrant.findMany({
    where: {
      accountId: order.userId,
      permissionKey: FULL_BOOK_PERMISSION,
      OR: [{ endsAt: null }, { endsAt: { gt: now } }]
    },
    select: { endsAt: true }
  })
  if (remaining.length === 0) {
    await tx.user.updateMany({
      where: { id: order.userId, plan: 'premium' },
      data: { plan: 'free', planExpiresAt: null }
    })
    return
  }
  const permanent = remaining.some(grant => grant.endsAt === null)
  let latest: Date | null = null
  for (const grant of remaining) {
    if (!grant.endsAt) continue
    if (!latest || grant.endsAt > latest) latest = grant.endsAt
  }
  await tx.user.updateMany({
    where: { id: order.userId, plan: 'premium' },
    data: { planExpiresAt: permanent ? null : latest }
  })
}

/**
 * 幂等地把订单置为 paid 并激活套餐授权。
 * 可被 mock 支付、微信回调、微信订单查询共用。
 */
export async function fulfillPaymentOrder(
  orderId: string,
  options: {
    provider: string
    providerOrderId: string
    userId?: string
    amountCents?: number
    paidAt?: Date
  }
): Promise<OrderWithPlan> {
  const order = await prisma.paymentOrder.findUnique({
    where: { id: orderId },
    include: { plan: { include: { permissions: true } } }
  })
  if (!order || (options.userId && order.userId !== options.userId)) {
    throw new Error('ORDER_NOT_FOUND')
  }
  if (order.status === 'paid') return order
  if (options.amountCents != null && options.amountCents !== order.amountCents) {
    throw new Error('PAYMENT_AMOUNT_MISMATCH')
  }

  const now = options.paidAt || new Date()
  const fulfilled = await prisma.$transaction(async tx => {
    // 本地已过期的订单如果微信确认已付款，仍以资金为准补授权。
    const updated = await tx.paymentOrder.updateMany({
      where: { id: orderId, status: { in: ['pending', 'closed'] } },
      data: {
        status: 'paid',
        paidAt: now,
        provider: options.provider,
        providerOrderId: options.providerOrderId
      }
    })
    if (updated.count === 0) {
      return tx.paymentOrder.findUniqueOrThrow({
        where: { id: orderId },
        include: { plan: { include: { permissions: true } } }
      })
    }

    await tx.user.update({
      where: { id: order.userId },
      data: { lastPaidAt: now }
    })

    const activation = activationForOrder(order)
    const vipCodeType = classVipCodeTypeFromPlan(activation.code)
    if (activation.kind === CLASS_CAPACITY_KIND) {
      const members = parseClassCapacityMembers(activation.code)
      if (members == null || !order.classGroupId) throw new Error('CLASS_GROUP_REQUIRED')
      const group = await tx.classGroup.findUnique({
        where: { id: order.classGroupId },
        select: { id: true, ownerId: true }
      })
      if (!group || group.ownerId !== order.userId) throw new Error('CLASS_GROUP_FORBIDDEN')
      const paidOthers = await tx.paymentOrder.findMany({
        where: {
          classGroupId: order.classGroupId,
          planCode: order.planCode,
          status: 'paid',
          id: { not: order.id }
        },
        select: { amountCents: true, refundedCents: true }
      })
      if (paidOthers.some(other => other.refundedCents < other.amountCents)) {
        throw new Error('CLASS_CAPACITY_ALREADY_PURCHASED')
      }
      await tx.classGroup.update({
        where: { id: group.id },
        data: { capacity: { increment: members } }
      })
    } else if (vipCodeType != null) {
      const quantity =
        order.classVipQuantity ?? parseClassVipCodePlan(order.planCode)?.quantity ?? 1
      if (!order.classGroupId) throw new Error('CLASS_GROUP_REQUIRED')
      const group = await tx.classGroup.findUnique({
        where: { id: order.classGroupId },
        select: { id: true, ownerId: true }
      })
      if (!group || group.ownerId !== order.userId) throw new Error('CLASS_GROUP_FORBIDDEN')
      await tx.classGroup.update({
        where: { id: group.id },
        data:
          vipCodeType === 'month'
            ? { vipMonthQuota: { increment: quantity } }
            : { vipYearQuota: { increment: quantity } }
      })
    } else {
      await activatePlanInTx(tx, order.userId, activation, {
        source: 'order',
        orderId,
        now
      })
    }
    return tx.paymentOrder.findUniqueOrThrow({
      where: { id: orderId },
      include: { plan: { include: { permissions: true } } }
    })
  })
  // 支付成功后权限立即生效（避免权限短缓存让用户看到 403）
  await invalidatePermissionCache(order.userId)
  await invalidateAccountRuntime(order.userId)
  if (order.status !== 'paid' && fulfilled.status === 'paid') {
    notifyAdminQuiet(
      '新订单支付成功',
      [
        `订单：${order.id}`,
        `套餐：${order.plan?.name || order.planCode}（${order.planCode}）`,
        `金额：¥${(order.amountCents / 100).toFixed(2)}`,
        `用户ID：${order.userId}`,
        `渠道：${options.provider}`
      ],
      'info'
    )
  }
  return fulfilled
}

/**
 * 仅用于 mock 渠道：生产/微信支付下会拒绝，必须走微信回调或状态查询。
 */
export async function payPaymentOrder(userId: string, orderId: string) {
  const existing = await findOrderWithPlan(orderId, userId)
  if (!existing) throw new Error('ORDER_NOT_FOUND')
  // 已支付订单保持幂等，即使当前渠道已经切换
  if (existing.status === 'paid') return existing
  if (existing.status !== 'pending') throw new Error('ORDER_NOT_PAYABLE')
  if (resolvePaymentProvider() !== 'mock') {
    throw new Error('MOCK_PAYMENT_DISABLED')
  }
  return fulfillPaymentOrder(orderId, {
    provider: 'mock',
    providerOrderId: `mock_${orderId}`,
    userId
  })
}

export async function listPaymentOrders(userId: string) {
  return prisma.paymentOrder.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 50
  })
}

/** 用户取消未支付订单：微信单尽量同步关闭，本地幂等置 closed。 */
export async function closePaymentOrder(
  userId: string,
  orderId: string
): Promise<OrderWithPlan> {
  const order = await findOrderWithPlan(orderId, userId)
  if (!order) throw new Error('ORDER_NOT_FOUND')
  if (order.status === 'paid') throw new Error('ORDER_ALREADY_PAID')
  if (order.status !== 'pending') return order

  if (order.provider === 'wechat' && order.outTradeNo) {
    try {
      await getWechatPayClient().closeOrder(order.outTradeNo)
    } catch (error) {
      if (error instanceof WechatPayError && error.code === 'ORDERPAID') {
        // 已支付：交给查询/回调补授权，不能本地关单。
        return getPaymentOrder(userId, orderId)
      }
      console.error('[billing] wechat close order failed:', (error as Error).message)
    }
  }

  return markOrderClosed(orderId, userId, order)
}

/**
 * 管理员发起退款（mock 立即可用，微信异步回调落账）。
 * 发起时预占 refundedCents，失败时释放，避免并发超退。
 */
export async function refundPaymentOrder(
  orderId: string,
  input: RefundOrderInput = {}
): Promise<RefundWithOrder> {
  const order = await prisma.paymentOrder.findUnique({ where: { id: orderId } })
  if (!order) throw new Error('ORDER_NOT_FOUND')
  if (order.status !== 'paid') throw new Error('ORDER_NOT_REFUNDABLE')

  const { amountCents, reason } = resolveRefundRequest(order, input)
  const outRefundNo = randomWechatNo()
  const refund = await prisma.$transaction(async tx => {
    const reserved = await tx.paymentOrder.updateMany({
      where: {
        id: order.id,
        status: 'paid',
        refundedCents: { lte: order.amountCents - amountCents }
      },
      data: { refundedCents: { increment: amountCents } }
    })
    if (reserved.count === 0) throw new Error('REFUND_AMOUNT_EXCEEDED')
    return tx.paymentRefund.create({
      data: {
        orderId: order.id,
        userId: order.userId,
        outRefundNo,
        amountCents,
        status: 'processing',
        provider: order.provider,
        reason
      }
    })
  })

  if (order.provider === 'mock') {
    await applyRefundSuccess(refund.id, `mock_refund_${refund.id}`)
    return loadRefund(refund.id)
  }
  if (order.provider !== 'wechat') {
    await markRefundFailed(refund.id, 'REFUND_PROVIDER_UNSUPPORTED')
    throw new Error('REFUND_PROVIDER_UNSUPPORTED')
  }

  try {
    const client = getWechatPayClient()
    const result = await client.refund({
      outTradeNo: order.outTradeNo || order.id.replace(/-/g, ''),
      outRefundNo,
      amountCents,
      totalCents: order.amountCents,
      reason: reason || undefined
    })
    if (result.status === 'SUCCESS') {
      await applyRefundSuccess(refund.id, result.refundId)
    } else if (result.status === 'CLOSED' || result.status === 'ABNORMAL') {
      await markRefundFailed(refund.id, result.status)
    } else {
      await prisma.paymentRefund.update({
        where: { id: refund.id },
        data: { providerRefundId: result.refundId || null }
      })
    }
  } catch (error) {
    // 4xx/配置错误可确定微信未受理；5xx/网络错误保持 processing，等回调或人工核对。
    const definitive = error instanceof WechatPayError && (!error.status || error.status < 500)
    if (definitive) {
      await markRefundFailed(refund.id, (error as Error).message || 'WECHAT_PAY_REFUND_FAILED')
    } else {
      console.error('[billing] wechat refund submit unknown:', (error as Error).message)
    }
    throw error
  }

  return loadRefund(refund.id)
}

async function markOrderClosed(
  orderId: string,
  userId: string,
  fallback: OrderWithPlan
): Promise<OrderWithPlan> {
  await prisma.paymentOrder.updateMany({
    where: { id: orderId, status: 'pending' },
    data: { status: 'closed', closedAt: new Date() }
  })
  return (await findOrderWithPlan(orderId, userId)) || fallback
}

async function loadRefund(refundId: string): Promise<RefundWithOrder> {
  const refund = await prisma.paymentRefund.findUnique({
    where: { id: refundId },
    include: { order: { include: { plan: true } } }
  })
  if (!refund) throw new Error('REFUND_NOT_FOUND')
  return refund
}

async function findOrderWithPlan(orderId: string, userId: string): Promise<OrderWithPlan | null> {
  return prisma.paymentOrder.findFirst({
    where: { id: orderId, userId },
    include: { plan: { include: { permissions: true } } }
  })
}
