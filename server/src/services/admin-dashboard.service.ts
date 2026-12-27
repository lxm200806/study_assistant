import prisma from '../prisma/client'
import { addDaysToKey, startOfDayKey, todayKey } from '../utils/date-key'

export interface DashboardTrendPoint {
  date: string
  newUsers: number
  paidOrders: number
  paidAmountCents: number
  refundedCents: number
  netCents: number
  payingUsers: number
  dau: number
}

function percent(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 10000) / 100 : 0
}

/** 经营看板：核心指标、近期趋势与套餐销量排行。 */
export async function getAdminDashboard(daysInput = 7) {
  const days = Math.min(90, Math.max(1, Math.trunc(Number(daysInput) || 7)))
  const now = new Date()
  const today = todayKey(now)
  const keys: string[] = []
  for (let i = days - 1; i >= 0; i -= 1) keys.push(addDaysToKey(today, -i))
  const rangeStart = startOfDayKey(keys[0])
  const todayStart = startOfDayKey(today)
  const [year, month] = today.split('-').map(Number)
  const monthStart = startOfDayKey(`${year}-${String(month).padStart(2, '0')}-01`)
  const weekKeys = Array.from({ length: 7 }, (_, index) => addDaysToKey(today, -index))

  const [
    totalUsers,
    newUsersToday,
    newUsersMonth,
    dauToday,
    wauGroups,
    monthPaid,
    todayPaid,
    todayRefunds,
    monthRefunds,
    totalPayingGroups,
    repurchaseGroups,
    monthPayingGroups,
    trendUsers,
    trendOrders,
    trendRefunds,
    trendDau,
    planGroups
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { createdAt: { gte: todayStart } } }),
    prisma.user.count({ where: { createdAt: { gte: monthStart } } }),
    prisma.accountDailyActive.count({ where: { date: today } }),
    prisma.accountDailyActive.groupBy({
      by: ['userId'],
      where: { date: { in: weekKeys } }
    }),
    prisma.paymentOrder.aggregate({
      where: { status: 'paid', paidAt: { gte: monthStart } },
      _count: { _all: true },
      _sum: { amountCents: true }
    }),
    prisma.paymentOrder.aggregate({
      where: { status: 'paid', paidAt: { gte: todayStart } },
      _count: { _all: true },
      _sum: { amountCents: true }
    }),
    prisma.paymentRefund.aggregate({
      where: { status: 'succeeded', createdAt: { gte: todayStart } },
      _sum: { amountCents: true }
    }),
    prisma.paymentRefund.aggregate({
      where: { status: 'succeeded', createdAt: { gte: monthStart } },
      _sum: { amountCents: true }
    }),
    prisma.paymentOrder.groupBy({
      by: ['userId'],
      where: { status: 'paid' }
    }),
    prisma.paymentOrder.groupBy({
      by: ['userId'],
      where: { status: 'paid' },
      _count: { _all: true }
    }),
    prisma.paymentOrder.groupBy({
      by: ['userId'],
      where: { status: 'paid', paidAt: { gte: monthStart } }
    }),
    prisma.user.findMany({
      where: { createdAt: { gte: rangeStart } },
      select: { createdAt: true }
    }),
    prisma.paymentOrder.findMany({
      where: { status: 'paid', paidAt: { gte: rangeStart } },
      select: { userId: true, paidAt: true, amountCents: true }
    }),
    prisma.paymentRefund.findMany({
      where: { status: 'succeeded', createdAt: { gte: rangeStart } },
      select: { createdAt: true, amountCents: true }
    }),
    prisma.accountDailyActive.groupBy({
      by: ['date'],
      where: { date: { in: keys } },
      _count: { _all: true }
    }),
    prisma.paymentOrder.groupBy({
      by: ['planCode'],
      where: { status: 'paid' },
      _count: { _all: true },
      _sum: { amountCents: true, refundedCents: true }
    })
  ])

  const trendMap = new Map<string, DashboardTrendPoint>()
  for (const date of keys) {
    trendMap.set(date, {
      date,
      newUsers: 0,
      paidOrders: 0,
      paidAmountCents: 0,
      refundedCents: 0,
      netCents: 0,
      payingUsers: 0,
      dau: 0
    })
  }
  for (const user of trendUsers) {
    const bucket = trendMap.get(todayKey(user.createdAt))
    if (bucket) bucket.newUsers += 1
  }
  const payingSets = new Map<string, Set<string>>()
  for (const key of keys) payingSets.set(key, new Set())
  let todayPayingUsers = 0
  const todayPayingSet = new Set<string>()
  for (const order of trendOrders) {
    if (!order.paidAt) continue
    const bucket = trendMap.get(todayKey(order.paidAt))
    if (bucket) {
      bucket.paidOrders += 1
      bucket.paidAmountCents += order.amountCents
      payingSets.get(bucket.date)?.add(order.userId)
    }
    if (order.paidAt >= todayStart) todayPayingSet.add(order.userId)
  }
  for (const refund of trendRefunds) {
    const bucket = trendMap.get(todayKey(refund.createdAt))
    if (bucket) bucket.refundedCents += refund.amountCents
  }
  todayPayingUsers = todayPayingSet.size
  for (const [date, set] of payingSets) {
    const bucket = trendMap.get(date)
    if (bucket) {
      bucket.payingUsers = set.size
      bucket.netCents = bucket.paidAmountCents - bucket.refundedCents
    }
  }
  for (const row of trendDau) {
    const bucket = trendMap.get(row.date)
    if (bucket) bucket.dau = row._count._all
  }

  const planCodes = planGroups.map(group => group.planCode)
  const planRows = planCodes.length
    ? await prisma.membershipPlan.findMany({
        where: { code: { in: planCodes } },
        select: { code: true, name: true }
      })
    : []
  const planNames = new Map(planRows.map(row => [row.code, row.name]))
  const planRanking = planGroups
    .map(group => {
      const amountCents = group._sum.amountCents || 0
      const refundedCents = group._sum.refundedCents || 0
      return {
        planCode: group.planCode,
        planName: planNames.get(group.planCode) || group.planCode,
        orderCount: group._count._all,
        amountCents,
        refundedCents,
        netCents: amountCents - refundedCents
      }
    })
    .sort((a, b) => b.amountCents - a.amountCents)
    .slice(0, 10)

  const monthPaidCents = monthPaid._sum.amountCents || 0
  const monthRefundedCents = monthRefunds._sum.amountCents || 0
  const todayPaidCents = todayPaid._sum.amountCents || 0
  const todayRefundedCents = todayRefunds._sum.amountCents || 0
  const totalPayingUsers = totalPayingGroups.length
  const repurchaseUsers = repurchaseGroups.filter(group => group._count._all >= 2).length

  return {
    generatedAt: now.toISOString(),
    days,
    range: { from: keys[0], to: today },
    summary: {
      users: {
        total: totalUsers,
        newToday: newUsersToday,
        newMonth: newUsersMonth,
        dauToday,
        wau: wauGroups.length
      },
      revenue: {
        todayPaidCents: todayPaidCents,
        todayRefundedCents,
        todayNetCents: todayPaidCents - todayRefundedCents,
        monthPaidCents,
        monthRefundedCents,
        monthNetCents: monthPaidCents - monthRefundedCents
      },
      orders: {
        todayPaidCount: todayPaid._count._all,
        monthPaidCount: monthPaid._count._all
      },
      paying: {
        totalPayingUsers,
        monthPayingUsers: monthPayingGroups.length,
        todayPayingUsers,
        repurchaseUsers,
        conversionRate: percent(totalPayingUsers, totalUsers),
        repurchaseRate: percent(repurchaseUsers, totalPayingUsers),
        monthRefundRate: percent(monthRefundedCents, monthPaidCents)
      }
    },
    trend: keys.map(date => trendMap.get(date)!),
    planRanking
  }
}
