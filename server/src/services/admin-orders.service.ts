import type { Prisma } from '@prisma/client'
import prisma from '../prisma/client'

const adminOrderListInclude = {
  user: {
    select: {
      id: true,
      username: true,
      displayName: true,
      wxNickname: true,
      phone: true,
      isGuest: true
    }
  },
  plan: {
    select: {
      code: true,
      name: true,
      kind: true,
      subject: true,
      days: true
    }
  }
} satisfies Prisma.PaymentOrderInclude

type AdminOrderListRow = Prisma.PaymentOrderGetPayload<{
  include: typeof adminOrderListInclude
}>

function userSummary(user: AdminOrderListRow['user']) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    nickname: user.displayName || user.wxNickname || user.username,
    phone: user.phone,
    isGuest: user.isGuest
  }
}

function mapOrderRow(row: AdminOrderListRow) {
  return {
    id: row.id,
    planCode: row.planCode,
    planName: row.plan.name,
    planKind: row.plan.kind,
    planSubject: row.plan.subject,
    planDays: row.plan.days,
    amountCents: row.amountCents,
    refundedCents: row.refundedCents,
    refundableCents: Math.max(0, row.amountCents - row.refundedCents),
    status: row.status,
    provider: row.provider,
    channel: row.channel,
    outTradeNo: row.outTradeNo,
    providerOrderId: row.providerOrderId,
    classGroupId: row.classGroupId,
    classVipQuantity: row.classVipQuantity,
    createdAt: row.createdAt,
    paidAt: row.paidAt,
    user: userSummary(row.user)
  }
}

export function buildAdminOrderWhere(input: { q?: string; status?: string }): Prisma.PaymentOrderWhereInput {
  const query = String(input.q || '').trim()
  const status = String(input.status || '').trim()
  return {
    ...(status ? { status } : {}),
    ...(query
      ? {
          OR: [
            { id: { contains: query, mode: 'insensitive' } },
            { outTradeNo: { contains: query, mode: 'insensitive' } },
            { providerOrderId: { contains: query, mode: 'insensitive' } },
            { planCode: { contains: query, mode: 'insensitive' } },
            { user: { username: { contains: query, mode: 'insensitive' } } },
            { user: { displayName: { contains: query, mode: 'insensitive' } } },
            { user: { phone: { contains: query, mode: 'insensitive' } } },
            { user: { wxNickname: { contains: query, mode: 'insensitive' } } },
            { plan: { name: { contains: query, mode: 'insensitive' } } }
          ]
        }
      : {})
  }
}

export function buildAdminOrderOrderBy(sort?: string): Prisma.PaymentOrderOrderByWithRelationInput[] {
  return sort === 'recent_paid'
    ? [{ paidAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }]
    : sort === 'amount_desc'
      ? [{ amountCents: 'desc' }, { createdAt: 'desc' }]
      : [{ createdAt: 'desc' }]
}

/** 管理后台订单列表：支持搜索、状态筛选、分页与排序。 */
export async function listAdminOrders(input: {
  q?: string
  status?: string
  sort?: string
  page?: number
  limit?: number
}) {
  const page = Math.max(1, Math.trunc(Number(input.page) || 1))
  const limit = Math.min(100, Math.max(1, Math.trunc(Number(input.limit) || 20)))
  const where = buildAdminOrderWhere(input)
  const orderBy = buildAdminOrderOrderBy(input.sort)

  const [total, rows, paidAggregate] = await Promise.all([
    prisma.paymentOrder.count({ where }),
    prisma.paymentOrder.findMany({
      where,
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
      include: adminOrderListInclude
    }),
    prisma.paymentOrder.aggregate({
      where: { ...where, status: 'paid' },
      _count: { _all: true },
      _sum: { amountCents: true, refundedCents: true }
    })
  ])

  return {
    total,
    page,
    limit,
    summary: {
      paidCount: paidAggregate._count._all,
      paidAmountCents: paidAggregate._sum.amountCents || 0,
      refundedAmountCents: paidAggregate._sum.refundedCents || 0
    },
    items: rows.map(mapOrderRow)
  }
}

/** 管理后台订单详情：付款人、套餐、渠道、退款记录与班级关联信息。 */
export async function getAdminOrder(id: string) {
  const order = await prisma.paymentOrder.findUnique({
    where: { id },
    include: {
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          wxNickname: true,
          phone: true,
          isGuest: true,
          createdAt: true,
          lastLoginAt: true,
          lastLoginSource: true
        }
      },
      plan: {
        include: {
          permissions: { orderBy: { permissionKey: 'asc' } }
        }
      },
      refunds: { orderBy: { createdAt: 'desc' } }
    }
  })
  if (!order) return null

  const classGroup = order.classGroupId
    ? await prisma.classGroup.findUnique({
        where: { id: order.classGroupId },
        select: { id: true, name: true, inviteCode: true }
      })
    : null

  return {
    id: order.id,
    planCode: order.planCode,
    planName: order.plan.name,
    amountCents: order.amountCents,
    refundedCents: order.refundedCents,
    refundableCents: Math.max(0, order.amountCents - order.refundedCents),
    status: order.status,
    provider: order.provider,
    providerOrderId: order.providerOrderId,
    outTradeNo: order.outTradeNo,
    channel: order.channel,
    payAppId: order.payAppId,
    prepayId: order.prepayId,
    payerOpenId: order.payerOpenId,
    codeUrl: order.codeUrl,
    h5Url: order.h5Url,
    payExpiresAt: order.payExpiresAt,
    closedAt: order.closedAt,
    classGroupId: order.classGroupId,
    classVipQuantity: order.classVipQuantity,
    planSnapshot: order.planSnapshot,
    createdAt: order.createdAt,
    paidAt: order.paidAt,
    user: {
      ...userSummary(order.user),
      createdAt: order.user.createdAt,
      lastLoginAt: order.user.lastLoginAt,
      lastLoginSource: order.user.lastLoginSource
    },
    plan: {
      code: order.plan.code,
      name: order.plan.name,
      kind: order.plan.kind,
      subject: order.plan.subject,
      description: order.plan.description,
      days: order.plan.days,
      priceCents: order.plan.priceCents,
      creditAmount: order.plan.creditAmount,
      permissions: order.plan.permissions.map(permission => ({
        permissionKey: permission.permissionKey,
        limitValue: permission.limitValue,
        period: permission.period
      }))
    },
    classGroup: classGroup
      ? { id: classGroup.id, name: classGroup.name, inviteCode: classGroup.inviteCode }
      : null,
    refunds: order.refunds.map(refund => ({
      id: refund.id,
      outRefundNo: refund.outRefundNo,
      amountCents: refund.amountCents,
      status: refund.status,
      provider: refund.provider,
      providerRefundId: refund.providerRefundId,
      reason: refund.reason,
      failureReason: refund.failureReason,
      createdAt: refund.createdAt,
      succeededAt: refund.succeededAt
    }))
  }
}
