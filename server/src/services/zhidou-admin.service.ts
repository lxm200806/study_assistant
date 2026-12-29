import { flushZhidouForAccount, invalidateAccountRuntime } from './account-runtime.service'
import prisma from '../prisma/client'
import { planZhidouAdjust } from './zhidou-admin-logic'
import { zhidouEntryTitle } from './zhidou-ledger'
import { getClassDefaultGroupQuota } from './settings.service'

const userSelect = {
  id: true,
  username: true,
  displayName: true,
  zhidou: true,
  plan: true,
  isAdmin: true,
  classOwnerEnabled: true,
  classGroupQuota: true
} as const

const adminUserListSelect = {
  id: true,
  username: true,
  displayName: true,
  wxNickname: true,
  wxAvatarUrl: true,
  phone: true,
  isGuest: true,
  zhidou: true,
  plan: true,
  isAdmin: true,
  adminRole: true,
  disabledAt: true,
  disabledReason: true,
  mergedIntoId: true,
  tags: true,
  classOwnerEnabled: true,
  classGroupQuota: true,
  wxOpenId: true,
  wxOaOpenId: true,
  wxWebOpenId: true,
  createdAt: true,
  lastLoginAt: true,
  lastLoginSource: true,
  lastPaidAt: true,
  _count: {
    select: {
      learners: { where: { archivedAt: null } }
    }
  }
} as const

function mapAdminUserRow(
  row: {
    id: string
    username: string
    displayName: string | null
    wxNickname: string | null
    wxAvatarUrl: string | null
    phone: string | null
    isGuest: boolean
    zhidou: number
    plan: string
    isAdmin: boolean
    adminRole: string
    disabledAt: Date | null
    disabledReason: string
    mergedIntoId: string | null
    tags: string
    classOwnerEnabled: boolean
    classGroupQuota: number | null
    wxOpenId: string | null
    wxOaOpenId: string | null
    wxWebOpenId: string | null
    createdAt: Date
    lastLoginAt: Date | null
    lastLoginSource: string | null
    lastPaidAt: Date | null
    _count: { learners: number }
  }
) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    nickname: row.displayName || row.wxNickname || row.username,
    wxNickname: row.wxNickname,
    wxAvatarUrl: row.wxAvatarUrl,
    phone: row.phone,
    isGuest: row.isGuest,
    zhidou: row.zhidou,
    plan: row.plan,
    isAdmin: row.isAdmin,
    adminRole: row.adminRole,
    disabledAt: row.disabledAt,
    disabledReason: row.disabledReason,
    mergedIntoId: row.mergedIntoId,
    tags: row.tags,
    classOwnerEnabled: row.classOwnerEnabled,
    classGroupQuota: row.classGroupQuota,
    createdAt: row.createdAt,
    lastLoginAt: row.lastLoginAt,
    lastLoginSource: row.lastLoginSource,
    lastPaidAt: row.lastPaidAt,
    learnerCount: row._count.learners,
    wechat: {
      miniProgram: Boolean(row.wxOpenId),
      officialAccount: Boolean(row.wxOaOpenId),
      websiteApp: Boolean(row.wxWebOpenId)
    }
  }
}

/** 管理后台用户列表：支持搜索、分页和按最近登录 / 注册 / 支付排序。 */
export async function listAdminUsers(input: {
  q?: string
  sort?: string
  page?: number
  limit?: number
}) {
  const query = String(input.q || '').trim()
  const page = Math.max(1, Math.trunc(Number(input.page) || 1))
  const limit = Math.min(100, Math.max(1, Math.trunc(Number(input.limit) || 20)))
  const where = query
    ? {
        OR: [
          { username: { contains: query, mode: 'insensitive' as const } },
          { displayName: { contains: query, mode: 'insensitive' as const } },
          { phone: { contains: query, mode: 'insensitive' as const } },
          { wxNickname: { contains: query, mode: 'insensitive' as const } }
        ]
      }
    : {}
  const orderBy =
    input.sort === 'recent_register'
      ? [{ createdAt: 'desc' as const }]
      : input.sort === 'recent_payment'
        ? [
            { lastPaidAt: { sort: 'desc' as const, nulls: 'last' as const } },
            { createdAt: 'desc' as const }
          ]
        : [
            { lastLoginAt: { sort: 'desc' as const, nulls: 'last' as const } },
            { createdAt: 'desc' as const }
          ]

  const [total, rows] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
      select: adminUserListSelect
    })
  ])
  return {
    total,
    page,
    limit,
    items: rows.map(mapAdminUserRow)
  }
}

export async function getAdminUser(id: string) {
  await flushZhidouForAccount(id)
  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      ...userSelect,
      wxOpenId: true,
      wxOaOpenId: true,
      wxWebOpenId: true,
      wxUnionId: true,
      wxNickname: true,
      wxAvatarUrl: true,
      wxProfileUpdatedAt: true,
      phone: true,
      isGuest: true,
      adminRole: true,
      disabledAt: true,
      disabledReason: true,
      adminNote: true,
      tags: true,
      mergedIntoId: true,
      hasOnboarded: true,
      activeRole: true,
      activeSubject: true,
      planExpiresAt: true,
      twoFactorEnabled: true,
      createdAt: true,
      lastLoginAt: true,
      lastLoginSource: true,
      lastPaidAt: true
    }
  })
  if (!user) return null
  const [
    learners,
    entries,
    classGroupCount,
    classGroupDefaultQuota,
    sessions,
    recentOrders,
    ordersAggregate
  ] = await Promise.all([
    prisma.learner.findMany({
      where: { accountId: id, archivedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, activeSubject: true, createdAt: true }
    }),
    prisma.zhiDouLedger.findMany({
      where: { accountId: id },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: {
        id: true,
        delta: true,
        balanceAfter: true,
        reason: true,
        note: true,
        wordLabel: true,
        createdAt: true,
        actor: { select: { username: true } }
      }
    }),
    prisma.classGroup.count({ where: { ownerId: id } }),
    getClassDefaultGroupQuota(),
    prisma.authSession.findMany({
      where: { userId: id },
      orderBy: { lastUsedAt: 'desc' },
      take: 10,
      select: {
        id: true,
        userAgent: true,
        ip: true,
        createdAt: true,
        lastUsedAt: true,
        revokedAt: true
      }
    }),
    prisma.paymentOrder.findMany({
      where: { userId: id },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: {
        id: true,
        planCode: true,
        amountCents: true,
        refundedCents: true,
        status: true,
        provider: true,
        channel: true,
        createdAt: true,
        paidAt: true,
        plan: { select: { name: true } }
      }
    }),
    prisma.paymentOrder.aggregate({
      where: { userId: id, status: 'paid' },
      _count: { _all: true },
      _sum: { amountCents: true, refundedCents: true }
    })
  ])
  const paidTotalCents = ordersAggregate._sum.amountCents || 0
  const refundedTotalCents = ordersAggregate._sum.refundedCents || 0
  return {
    ...user,
    nickname: user.displayName || user.wxNickname || user.username,
    wechat: {
      bound: {
        miniProgram: Boolean(user.wxOpenId),
        officialAccount: Boolean(user.wxOaOpenId),
        websiteApp: Boolean(user.wxWebOpenId)
      },
      miniProgramOpenId: user.wxOpenId || null,
      officialAccountOpenId: user.wxOaOpenId || null,
      websiteAppOpenId: user.wxWebOpenId || null,
      unionId: user.wxUnionId || null,
      nickname: user.wxNickname || null,
      avatarUrl: user.wxAvatarUrl || null,
      profileUpdatedAt: user.wxProfileUpdatedAt || null
    },
    classGroupQuotaEffective: user.classGroupQuota ?? classGroupDefaultQuota,
    classGroupDefaultQuota,
    classGroupCount,
    learners: learners.map(learner => ({
      id: learner.id,
      name: learner.name,
      activeSubject: learner.activeSubject,
      createdAt: learner.createdAt
    })),
    recentSessions: sessions.map(session => ({
      id: session.id,
      ip: session.ip,
      userAgent: session.userAgent,
      createdAt: session.createdAt,
      lastUsedAt: session.lastUsedAt,
      revoked: session.revokedAt != null
    })),
    recentOrders: recentOrders.map(order => ({
      id: order.id,
      planCode: order.planCode,
      planName: order.plan?.name || order.planCode,
      amountCents: order.amountCents,
      refundedCents: order.refundedCents,
      status: order.status,
      provider: order.provider,
      channel: order.channel,
      createdAt: order.createdAt,
      paidAt: order.paidAt
    })),
    ordersSummary: {
      paidCount: ordersAggregate._count._all,
      paidTotalCents,
      refundedTotalCents,
      netPaidCents: paidTotalCents - refundedTotalCents
    },
    entries: entries.map(row => ({
      id: row.id,
      delta: row.delta,
      balanceAfter: row.balanceAfter,
      reason: row.reason,
      note: row.note,
      word: row.wordLabel,
      title: zhidouEntryTitle(row.reason, row.wordLabel),
      createdAt: row.createdAt,
      actor: row.actor?.username || ''
    }))
  }
}

/** 改余额和写流水在同一个事务里。余额不够时两边都不写。 */
export async function adjustUserZhidou(actorId: string, userId: string, amount: number, reason: string, note: string) {
  const flushed = await flushZhidouForAccount(userId)
  if (!flushed) throw new Error('ZHI_DOU_FLUSH_FAILED')
  const result = await prisma.$transaction(async tx => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { zhidou: true, username: true }
    })
    if (!user) throw new Error('USER_NOT_FOUND')
    const plan = planZhidouAdjust(user.zhidou, amount, reason)
    const updated = await tx.user.update({
      where: { id: userId },
      data: { zhidou: plan.balanceAfter },
      select: { zhidou: true }
    })
    const entry = await tx.zhiDouLedger.create({
      data: {
        accountId: userId,
        actorId,
        delta: plan.delta,
        balanceAfter: plan.balanceAfter,
        reason: plan.reason,
        note
      }
    })
    return { balance: updated.zhidou, entry }
  })
  await invalidateAccountRuntime(userId)
  return result
}

export async function renameAdminUser(id: string, displayName: string) {
  const existing = await prisma.user.findUnique({ where: { id }, select: { id: true } })
  if (!existing) throw new Error('USER_NOT_FOUND')
  return prisma.user.update({
    where: { id },
    data: { displayName },
    select: userSelect
  })
}

export async function setUserClassOwner(id: string, enabled: boolean) {
  const existing = await prisma.user.findUnique({ where: { id }, select: { id: true } })
  if (!existing) throw new Error('USER_NOT_FOUND')
  return prisma.user.update({
    where: { id },
    data: { classOwnerEnabled: enabled },
    select: userSelect
  })
}

/** 设置用户可创建班级数；传 null 恢复使用全局默认。 */
export async function setUserClassGroupQuota(id: string, quota: number | null) {
  const existing = await prisma.user.findUnique({ where: { id }, select: { id: true } })
  if (!existing) throw new Error('USER_NOT_FOUND')
  return prisma.user.update({
    where: { id },
    data: { classGroupQuota: quota },
    select: userSelect
  })
}
