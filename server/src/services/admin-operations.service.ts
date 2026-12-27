import type { Prisma } from '@prisma/client'
import prisma from '../prisma/client'
import { PERMISSIONS_CATALOG } from '../entitlements/permissions'

export function listAdminPermissionCatalog() {
  return PERMISSIONS_CATALOG.map(item => ({ ...item }))
}

/** 订阅列表：默认 active 按到期时间升序，可筛选即将到期和按用户搜索。 */
export async function listAdminSubscriptions(input: {
  q?: string
  status?: string
  expiringDays?: number
  page?: number
  limit?: number
}) {
  const status = String(input.status || 'active')
  const page = Math.max(1, Math.trunc(Number(input.page) || 1))
  const limit = Math.min(100, Math.max(1, Math.trunc(Number(input.limit) || 20)))
  const query = String(input.q || '').trim()
  const now = new Date()
  const expiringDays = Number(input.expiringDays)
  const where: Prisma.SubscriptionWhereInput = {
    ...(status !== 'all' ? { status } : {}),
    ...(status === 'active' && Number.isFinite(expiringDays) && expiringDays > 0
      ? { endsAt: { gt: now, lte: new Date(now.getTime() + expiringDays * 24 * 60 * 60 * 1000) } }
      : {}),
    ...(query
      ? {
          account: {
            OR: [
              { username: { contains: query, mode: 'insensitive' } },
              { displayName: { contains: query, mode: 'insensitive' } },
              { phone: { contains: query, mode: 'insensitive' } },
              { wxNickname: { contains: query, mode: 'insensitive' } }
            ]
          }
        }
      : {})
  }
  const [total, rows] = await Promise.all([
    prisma.subscription.count({ where }),
    prisma.subscription.findMany({
      where,
      orderBy: status === 'active' ? { endsAt: 'asc' } : { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
      include: {
        account: {
          select: {
            id: true,
            username: true,
            displayName: true,
            wxNickname: true,
            phone: true,
            isGuest: true
          }
        },
        plan: { select: { name: true, subject: true, kind: true, days: true, priceCents: true } }
      }
    })
  ])
  return {
    total,
    page,
    limit,
    items: rows.map(row => ({
      id: row.id,
      accountId: row.accountId,
      user: {
        id: row.account.id,
        username: row.account.username,
        displayName: row.account.displayName,
        nickname: row.account.displayName || row.account.wxNickname || row.account.username,
        phone: row.account.phone,
        isGuest: row.account.isGuest
      },
      planCode: row.planCode,
      planName: row.plan.name,
      subject: row.plan.subject,
      kind: row.plan.kind,
      status: row.status,
      source: row.source,
      orderId: row.orderId,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      autoRenew: row.autoRenew,
      createdAt: row.createdAt
    }))
  }
}
