import type { Prisma } from '@prisma/client'
import prisma from '../prisma/client'
import { addDaysToKey, startOfDayKey, todayKey } from '../utils/date-key'
import {
  mapWechatRefundStatus,
  mapWechatTransactionStatus,
  parseWechatBill,
  type WechatBillKind
} from './wechat-bill-logic'

function buildDateKeys(from: string, to: string): string[] {
  const keys: string[] = []
  let cursor = from
  while (cursor <= to && keys.length < 400) {
    keys.push(cursor)
    cursor = addDaysToKey(cursor, 1)
  }
  return keys
}

function normalizeRange(fromInput?: string, toInput?: string): { from: string; to: string } {
  const today = todayKey()
  let from = fromInput || addDaysToKey(today, -29)
  let to = toInput || today
  if (from > to) {
    const temp = from
    from = to
    to = temp
  }
  if (to > today) to = today
  const minFrom = addDaysToKey(to, -365)
  if (from < minFrom) from = minFrom
  return { from, to }
}

/** 财务对账：按日期/渠道汇总已支付与退款，并列出需要人工跟进的异常。 */
export async function getFinanceReconciliation(input: { from?: string; to?: string } = {}) {
  const { from, to } = normalizeRange(input.from, input.to)
  const keys = buildDateKeys(from, to)
  const rangeStart = startOfDayKey(from)
  const rangeEnd = startOfDayKey(addDaysToKey(to, 1))
  const now = new Date()
  const staleBefore = new Date(now.getTime() - 15 * 60 * 1000)

  const [paidOrders, refunds, stuckRefunds, stalePending, missingTradeNo, refundedOrders] =
    await Promise.all([
      prisma.paymentOrder.findMany({
        where: { status: 'paid', paidAt: { gte: rangeStart, lt: rangeEnd } },
        select: {
          id: true,
          paidAt: true,
          amountCents: true,
          refundedCents: true,
          provider: true,
          channel: true
        }
      }),
      prisma.paymentRefund.findMany({
        where: {
          createdAt: { gte: rangeStart, lt: rangeEnd },
          status: { in: ['processing', 'succeeded'] }
        },
        select: {
          id: true,
          orderId: true,
          amountCents: true,
          status: true,
          provider: true,
          createdAt: true
        }
      }),
      prisma.paymentRefund.findMany({
        where: { status: 'processing', createdAt: { lt: staleBefore } },
        orderBy: { createdAt: 'asc' },
        take: 50,
        include: {
          order: {
            select: {
              id: true,
              planCode: true,
              amountCents: true,
              user: { select: { id: true, username: true, displayName: true } }
            }
          }
        }
      }),
      prisma.paymentOrder.findMany({
        where: {
          status: 'pending',
          provider: 'wechat',
          payExpiresAt: { lt: staleBefore }
        },
        orderBy: { createdAt: 'asc' },
        take: 50,
        include: {
          user: { select: { id: true, username: true, displayName: true } },
          plan: { select: { name: true } }
        }
      }),
      prisma.paymentOrder.findMany({
        where: {
          status: 'paid',
          provider: 'wechat',
          OR: [
            { providerOrderId: null },
            { providerOrderId: '' },
            { outTradeNo: null },
            { outTradeNo: '' }
          ]
        },
        orderBy: { paidAt: 'desc' },
        take: 50,
        include: {
          user: { select: { id: true, username: true, displayName: true } },
          plan: { select: { name: true } }
        }
      }),
      prisma.paymentOrder.findMany({
        where: { status: 'paid', refundedCents: { gt: 0 } },
        orderBy: { paidAt: 'desc' },
        take: 100,
        include: {
          refunds: {
            where: { status: { in: ['processing', 'succeeded'] } },
            select: { id: true, amountCents: true, status: true }
          },
          user: { select: { id: true, username: true, displayName: true } },
          plan: { select: { name: true } }
        }
      })
    ])

  const dailyMap = new Map<
    string,
    {
      date: string
      paidOrders: number
      paidAmountCents: number
      refundedCents: number
      processingRefundCents: number
      netCents: number
    }
  >()
  for (const date of keys) {
    dailyMap.set(date, {
      date,
      paidOrders: 0,
      paidAmountCents: 0,
      refundedCents: 0,
      processingRefundCents: 0,
      netCents: 0
    })
  }
  const channelMap = new Map<
    string,
    { provider: string; channel: string; paidOrders: number; paidAmountCents: number }
  >()
  let paidAmountCents = 0
  for (const order of paidOrders) {
    paidAmountCents += order.amountCents
    if (order.paidAt) {
      const row = dailyMap.get(todayKey(order.paidAt))
      if (row) {
        row.paidOrders += 1
        row.paidAmountCents += order.amountCents
      }
    }
    const channel = order.channel || ''
    const channelKey = `${order.provider}:${channel}`
    const channelRow = channelMap.get(channelKey) || {
      provider: order.provider,
      channel,
      paidOrders: 0,
      paidAmountCents: 0
    }
    channelRow.paidOrders += 1
    channelRow.paidAmountCents += order.amountCents
    channelMap.set(channelKey, channelRow)
  }
  let refundedCents = 0
  let processingRefundCents = 0
  for (const refund of refunds) {
    const row = dailyMap.get(todayKey(refund.createdAt))
    if (refund.status === 'succeeded') {
      refundedCents += refund.amountCents
      if (row) row.refundedCents += refund.amountCents
    } else {
      processingRefundCents += refund.amountCents
      if (row) row.processingRefundCents += refund.amountCents
    }
  }
  for (const row of dailyMap.values()) {
    row.netCents = row.paidAmountCents - row.refundedCents
  }

  const anomalies: Array<Record<string, unknown>> = []
  for (const refund of stuckRefunds) {
    anomalies.push({
      type: 'refund_processing_timeout',
      label: '退款长时间处理中',
      orderId: refund.orderId,
      refundId: refund.id,
      user: refund.order.user,
      planName: refund.order.planCode,
      amountCents: refund.amountCents,
      detail: `退款 ${refund.outRefundNo} 自 ${refund.createdAt.toISOString()} 起一直处于 processing`,
      createdAt: refund.createdAt
    })
  }
  for (const order of stalePending) {
    anomalies.push({
      type: 'wechat_order_pending_timeout',
      label: '微信订单超时未关单',
      orderId: order.id,
      user: order.user,
      planName: order.plan.name,
      amountCents: order.amountCents,
      detail: `订单已过支付有效期（${order.payExpiresAt?.toISOString() || '未知'}）仍为 pending`,
      createdAt: order.createdAt
    })
  }
  for (const order of missingTradeNo) {
    anomalies.push({
      type: 'wechat_paid_missing_trade_no',
      label: '微信已支付订单缺少交易号',
      orderId: order.id,
      user: order.user,
      planName: order.plan.name,
      amountCents: order.amountCents,
      detail: `providerOrderId=${order.providerOrderId || '空'}，outTradeNo=${order.outTradeNo || '空'}`,
      createdAt: order.paidAt || order.createdAt
    })
  }
  for (const order of refundedOrders) {
    const sum = order.refunds.reduce((total, refund) => total + refund.amountCents, 0)
    if (sum !== order.refundedCents) {
      anomalies.push({
        type: 'refund_amount_mismatch',
        label: '订单退款金额与退款单不一致',
        orderId: order.id,
        user: order.user,
        planName: order.plan.name,
        amountCents: order.refundedCents,
        detail: `订单 refundedCents=${order.refundedCents}，退款单合计=${sum}`,
        createdAt: order.paidAt || order.createdAt
      })
    }
  }

  return {
    generatedAt: now.toISOString(),
    range: { from, to },
    summary: {
      paidOrders: paidOrders.length,
      paidAmountCents,
      refundedCents,
      processingRefundCents,
      netCents: paidAmountCents - refundedCents,
    },
    daily: keys.map(date => dailyMap.get(date)!),
    channels: [...channelMap.values()].sort((a, b) => b.paidAmountCents - a.paidAmountCents),
    anomalies
  }
}

function normalizeNo(value: string): string {
  return String(value || '').trim()
}

/** 导入微信支付交易账单 / 退款账单 CSV 并与本地订单核对。 */
export async function verifyWechatBill(input: {
  filename?: string
  kind?: 'auto' | WechatBillKind
  content: string
}) {
  const parsed = parseWechatBill(input.content, input.kind === 'auto' ? undefined : input.kind)
  const warnings = [...parsed.warnings]
  let records = parsed.records
  if (records.length > 5000) {
    warnings.push(`账单共 ${records.length} 条记录，超过 5000 条，仅核对前 5000 条`)
    records = records.slice(0, 5000)
  }

  const merchantNos = [...new Set(records.map(item => normalizeNo(item.merchantNo)).filter(Boolean))]
  const providerNos = [...new Set(records.map(item => normalizeNo(item.providerNo)).filter(Boolean))]

  if (parsed.kind === 'transactions') {
    const or: Prisma.PaymentOrderWhereInput[] = []
    if (merchantNos.length) or.push({ outTradeNo: { in: merchantNos } }, { id: { in: merchantNos } })
    if (providerNos.length) or.push({ providerOrderId: { in: providerNos } })
    const orders = or.length
      ? await prisma.paymentOrder.findMany({
          where: { OR: or },
          select: {
            id: true,
            outTradeNo: true,
            providerOrderId: true,
            status: true,
            amountCents: true,
            provider: true
          }
        })
      : []
    const byOutTradeNo = new Map<string, (typeof orders)[number]>()
    const byProvider = new Map<string, (typeof orders)[number]>()
    const byId = new Map<string, (typeof orders)[number]>()
    for (const order of orders) {
      if (order.outTradeNo) byOutTradeNo.set(order.outTradeNo, order)
      if (order.providerOrderId) byProvider.set(order.providerOrderId, order)
      byId.set(order.id, order)
    }
    let matched = 0
    let mismatched = 0
    let notFound = 0
    const items = records.map(record => {
      const order =
        byOutTradeNo.get(normalizeNo(record.merchantNo)) ||
        byProvider.get(normalizeNo(record.providerNo)) ||
        byId.get(normalizeNo(record.merchantNo))
      if (!order) {
        notFound += 1
        return {
          line: record.line,
          merchantNo: record.merchantNo,
          providerNo: record.providerNo,
          amountCents: record.amountCents,
          status: record.status,
          tradeTime: record.tradeTime,
          matched: false,
          matchedOrderId: null,
          orderStatus: null,
          issues: ['未找到对应订单']
        }
      }
      const issues: string[] = []
      if (order.amountCents !== record.amountCents) {
        issues.push(
          `金额不一致：账单 ${(record.amountCents / 100).toFixed(2)} 元，系统 ${(order.amountCents / 100).toFixed(2)} 元`
        )
      }
      const mapped = mapWechatTransactionStatus(record.status)
      if (mapped !== 'unknown' && mapped !== order.status) {
        issues.push(`状态不一致：账单 ${record.status}，系统 ${order.status}`)
      }
      if (record.providerNo && order.providerOrderId && record.providerNo !== order.providerOrderId) {
        issues.push(`微信交易号不一致：账单 ${record.providerNo}，系统 ${order.providerOrderId}`)
      }
      if (issues.length === 0) matched += 1
      else mismatched += 1
      return {
        line: record.line,
        merchantNo: record.merchantNo,
        providerNo: record.providerNo,
        amountCents: record.amountCents,
        status: record.status,
        tradeTime: record.tradeTime,
        matched: issues.length === 0,
        matchedOrderId: order.id,
        orderStatus: order.status,
        issues
      }
    })
    return {
      kind: parsed.kind,
      filename: input.filename || '',
      total: records.length,
      matched,
      mismatched,
      notFound,
      warnings,
      items
    }
  }

  const or: Prisma.PaymentRefundWhereInput[] = []
  if (merchantNos.length) or.push({ outRefundNo: { in: merchantNos } })
  if (providerNos.length) or.push({ providerRefundId: { in: providerNos } })
  const refunds = or.length
    ? await prisma.paymentRefund.findMany({
        where: { OR: or },
        select: {
          id: true,
          orderId: true,
          outRefundNo: true,
          providerRefundId: true,
          amountCents: true,
          status: true
        }
      })
    : []
  const byOutRefundNo = new Map<string, (typeof refunds)[number]>()
  const byProviderRefundId = new Map<string, (typeof refunds)[number]>()
  for (const refund of refunds) {
    if (refund.outRefundNo) byOutRefundNo.set(refund.outRefundNo, refund)
    if (refund.providerRefundId) byProviderRefundId.set(refund.providerRefundId, refund)
  }
  let matched = 0
  let mismatched = 0
  let notFound = 0
  const items = records.map(record => {
    const refund =
      byOutRefundNo.get(normalizeNo(record.merchantNo)) ||
      byProviderRefundId.get(normalizeNo(record.providerNo))
    if (!refund) {
      notFound += 1
      return {
        line: record.line,
        merchantNo: record.merchantNo,
        providerNo: record.providerNo,
        amountCents: record.amountCents,
        status: record.status,
        tradeTime: record.tradeTime,
        matched: false,
        matchedOrderId: null,
        orderStatus: null,
        issues: ['未找到对应退款单']
      }
    }
    const issues: string[] = []
    if (refund.amountCents !== record.amountCents) {
      issues.push(
        `金额不一致：账单 ${(record.amountCents / 100).toFixed(2)} 元，系统 ${(refund.amountCents / 100).toFixed(2)} 元`
      )
    }
    const mapped = mapWechatRefundStatus(record.status)
    if (mapped !== 'unknown' && mapped !== refund.status) {
      issues.push(`状态不一致：账单 ${record.status}，系统 ${refund.status}`)
    }
    if (issues.length === 0) matched += 1
    else mismatched += 1
    return {
      line: record.line,
      merchantNo: record.merchantNo,
      providerNo: record.providerNo,
      amountCents: record.amountCents,
      status: record.status,
      tradeTime: record.tradeTime,
      matched: issues.length === 0,
      matchedOrderId: refund.orderId,
      matchedRefundId: refund.id,
      orderStatus: refund.status,
      issues
    }
  })
  return {
    kind: parsed.kind,
    filename: input.filename || '',
    total: records.length,
    matched,
    mismatched,
    notFound,
    warnings,
    items
  }
}
