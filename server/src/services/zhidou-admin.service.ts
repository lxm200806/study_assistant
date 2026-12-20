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

export async function searchAdminUsers(q: string) {
  const query = q.trim()
  if (!query) return []
  return prisma.user.findMany({
    where: {
      OR: [
        { username: { contains: query, mode: 'insensitive' } },
        { displayName: { contains: query, mode: 'insensitive' } }
      ]
    },
    take: 20,
    orderBy: { username: 'asc' },
    select: userSelect
  })
}

export async function getAdminUser(id: string) {
  const user = await prisma.user.findUnique({ where: { id }, select: userSelect })
  if (!user) return null
  const [entries, classGroupCount, classGroupDefaultQuota] = await Promise.all([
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
    getClassDefaultGroupQuota()
  ])
  return {
    ...user,
    classGroupQuotaEffective: user.classGroupQuota ?? classGroupDefaultQuota,
    classGroupDefaultQuota,
    classGroupCount,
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
  return prisma.$transaction(async tx => {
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
