import { flushZhidouForAccount, invalidateAccountRuntime } from './account-runtime.service'
import type { Prisma } from '@prisma/client'
import prisma from '../prisma/client'
import { revokeAllSessions } from './auth-session.service'
import { dropUserCache } from './auth-cache.service'
import { ensureActiveLearner } from './family.service'
import { invalidatePermissionCache } from '../entitlements/entitlement.service'
import { normalizeAdminRole } from '../middleware/admin'

async function requireUser(id: string) {
  const user = await prisma.user.findUnique({ where: { id }, select: { id: true } })
  if (!user) throw new Error('USER_NOT_FOUND')
}

export async function setUserDisabled(id: string, disabled: boolean, reason = '') {
  await requireUser(id)
  const data = disabled
    ? { disabledAt: new Date(), disabledReason: String(reason || '').trim().slice(0, 200) }
    : { disabledAt: null, disabledReason: '' }
  const user = await prisma.user.update({
    where: { id },
    data,
    select: { id: true, disabledAt: true, disabledReason: true }
  })
  if (disabled) await revokeAllSessions(id)
  return user
}

export async function setUserPhone(id: string, phone: string | null) {
  await requireUser(id)
  const normalized = phone == null || phone === '' ? null : String(phone).trim()
  if (normalized) {
    const taken = await prisma.user.findUnique({ where: { phone: normalized }, select: { id: true } })
    if (taken && taken.id !== id) throw new Error('PHONE_TAKEN')
    const updated = await prisma.user.update({
      where: { id },
      data: { phone: normalized, isGuest: false },
      select: { id: true, phone: true, isGuest: true }
    })
    await invalidateAccountRuntime(id)
    return updated
  }
  const updated = await prisma.user.update({
    where: { id },
    data: { phone: null },
    select: { id: true, phone: true, isGuest: true }
  })
  await invalidateAccountRuntime(id)
  return updated
}

export async function setUserAdminMeta(
  id: string,
  input: { adminNote?: string; tags?: string }
) {
  await requireUser(id)
  return prisma.user.update({
    where: { id },
    data: {
      ...(input.adminNote !== undefined ? { adminNote: input.adminNote } : {}),
      ...(input.tags !== undefined ? { tags: input.tags } : {})
    },
    select: { id: true, adminNote: true, tags: true }
  })
}

export async function setUserAdminRole(
  id: string,
  role: 'super_admin' | 'ops' | 'support' | 'finance' | null
) {
  await requireUser(id)
  const updated = await prisma.user.update({
    where: { id },
    data:
      role == null
        ? { isAdmin: false, adminRole: 'super_admin' }
        : { isAdmin: true, adminRole: normalizeAdminRole(role) },
    select: { id: true, isAdmin: true, adminRole: true }
  })
  await invalidateAccountRuntime(id)
  return updated
}

export async function forceLogoutUser(id: string) {
  await requireUser(id)
  await revokeAllSessions(id)
  return { userId: id, loggedOut: true }
}

/** 管理员查看某个用户的完整登录设备记录（分页）。 */
export async function listAdminUserSessions(
  userId: string,
  input: { page?: number; limit?: number } = {}
) {
  await requireUser(userId)
  const page = Math.max(1, Math.trunc(Number(input.page) || 1))
  const limit = Math.min(100, Math.max(1, Math.trunc(Number(input.limit) || 50)))
  const [total, rows] = await Promise.all([
    prisma.authSession.count({ where: { userId } }),
    prisma.authSession.findMany({
      where: { userId },
      orderBy: { lastUsedAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true,
        ip: true,
        userAgent: true,
        createdAt: true,
        lastUsedAt: true,
        revokedAt: true
      }
    })
  ])
  return {
    total,
    page,
    limit,
    items: rows.map(row => ({
      id: row.id,
      ip: row.ip,
      userAgent: row.userAgent,
      createdAt: row.createdAt,
      lastUsedAt: row.lastUsedAt,
      revoked: row.revokedAt != null,
      revokedAt: row.revokedAt
    }))
  }
}

export interface MergeUsersResult {
  sourceUserId: string
  targetUserId: string
  moved: Record<string, number>
  skipped: Record<string, number>
}

/** 把 source 账号的学习、订单、权益、班级等数据并入 target，并停用 source。 */
export async function mergeUsers(
  actorId: string,
  sourceUserId: string,
  targetUserId: string
): Promise<MergeUsersResult> {
  if (sourceUserId === targetUserId) throw new Error('MERGE_SAME_USER')
  // 合并前先把两个账号内存里未落库的扣豆写掉，避免余额合并少算扣豆。
  await Promise.all([flushZhidouForAccount(sourceUserId), flushZhidouForAccount(targetUserId)])
  const [source, target] = await Promise.all([
    prisma.user.findUnique({ where: { id: sourceUserId } }),
    prisma.user.findUnique({ where: { id: targetUserId } })
  ])
  if (!source || !target) throw new Error('USER_NOT_FOUND')
  if (source.mergedIntoId) throw new Error('SOURCE_ALREADY_MERGED')
  if (target.disabledAt || target.mergedIntoId) throw new Error('TARGET_USER_UNAVAILABLE')

  const moved: Record<string, number> = {}
  const skipped: Record<string, number> = {}
  await prisma.$transaction(async tx => {
    await tx.user.update({ where: { id: sourceUserId }, data: { activeLearnerId: null } })

    moved.learners = (
      await tx.learner.updateMany({
        where: { accountId: sourceUserId },
        data: { accountId: targetUserId }
      })
    ).count
    moved.paymentOrders = (
      await tx.paymentOrder.updateMany({
        where: { userId: sourceUserId },
        data: { userId: targetUserId }
      })
    ).count
    moved.paymentRefunds = (
      await tx.paymentRefund.updateMany({
        where: { userId: sourceUserId },
        data: { userId: targetUserId }
      })
    ).count
    moved.subscriptions = (
      await tx.subscription.updateMany({
        where: { accountId: sourceUserId },
        data: { accountId: targetUserId }
      })
    ).count
    moved.entitlementGrants = (
      await tx.entitlementGrant.updateMany({
        where: { accountId: sourceUserId },
        data: { accountId: targetUserId }
      })
    ).count
    moved.classGroups = (
      await tx.classGroup.updateMany({
        where: { ownerId: sourceUserId },
        data: { ownerId: targetUserId }
      })
    ).count
    moved.classVipCodes = (
      await tx.classVipCode.updateMany({
        where: { accountId: sourceUserId },
        data: { accountId: targetUserId }
      })
    ).count
    moved.chineseResources = (
      await tx.chineseResource.updateMany({
        where: { uploadedBy: sourceUserId },
        data: { uploadedBy: targetUserId }
      })
    ).count
    moved.chineseCards = (
      await tx.chinesePublished.updateMany({
        where: { createdBy: sourceUserId },
        data: { createdBy: targetUserId }
      })
    ).count
    moved.feedbacks = (
      await tx.feedback.updateMany({
        where: { userId: sourceUserId },
        data: { userId: targetUserId }
      })
    ).count

    // 书本解锁：目标已解锁的书跳过
    const targetUnlocks = await tx.userBookUnlock.findMany({
      where: { userId: targetUserId },
      select: { bookId: true }
    })
    const targetBookIds = targetUnlocks.map(row => row.bookId)
    if (targetBookIds.length > 0) {
      await tx.userBookUnlock.deleteMany({
        where: { userId: sourceUserId, bookId: { in: targetBookIds } }
      })
    }
    moved.bookUnlocks = (
      await tx.userBookUnlock.updateMany({
        where: { userId: sourceUserId },
        data: { userId: targetUserId }
      })
    ).count

    // 推送 token：token 全局唯一，重复的丢弃来源账号
    const targetTokens = await tx.pushToken.findMany({
      where: { userId: targetUserId },
      select: { token: true }
    })
    const tokenSet = new Set(targetTokens.map(row => row.token))
    const sourceTokens = await tx.pushToken.findMany({ where: { userId: sourceUserId } })
    for (const row of sourceTokens) {
      if (tokenSet.has(row.token)) {
        await tx.pushToken.delete({ where: { id: row.id } })
      } else {
        await tx.pushToken.update({ where: { id: row.id }, data: { userId: targetUserId } })
      }
    }
    moved.pushTokens = sourceTokens.length

    // 每日活跃：同一天合并保留较早记录
    const sourceActives = await tx.accountDailyActive.findMany({
      where: { userId: sourceUserId }
    })
    for (const row of sourceActives) {
      const existing = await tx.accountDailyActive.findUnique({
        where: { userId_date: { userId: targetUserId, date: row.date } }
      })
      if (!existing) {
        await tx.accountDailyActive.create({
          data: { userId: targetUserId, date: row.date, lastSeenAt: row.lastSeenAt }
        })
      }
    }
    await tx.accountDailyActive.deleteMany({ where: { userId: sourceUserId } })
    moved.dailyActives = sourceActives.length

    // 使用量配额：同 key 相加，其余改归属
    const sourceCounters = await tx.usageCounter.findMany({
      where: { accountId: sourceUserId }
    })
    for (const row of sourceCounters) {
      const existing = await tx.usageCounter.findUnique({
        where: {
          accountId_scopeId_permissionKey_periodKey: {
            accountId: targetUserId,
            scopeId: row.scopeId,
            permissionKey: row.permissionKey,
            periodKey: row.periodKey
          }
        }
      })
      if (existing) {
        await tx.usageCounter.update({
          where: { id: existing.id },
          data: { used: existing.used + row.used }
        })
        await tx.usageCounter.delete({ where: { id: row.id } })
      } else {
        await tx.usageCounter.update({
          where: { id: row.id },
          data: { accountId: targetUserId }
        })
      }
    }
    moved.usageCounters = sourceCounters.length

    // 班级成员：同一班级已存在则保留目标记录，来源成员保留在来源账号（已停用）
    const sourceMembers = await tx.classMember.findMany({
      where: { accountId: sourceUserId }
    })
    let skippedMembers = 0
    for (const member of sourceMembers) {
      const existing = await tx.classMember.findUnique({
        where: { groupId_accountId: { groupId: member.groupId, accountId: targetUserId } }
      })
      if (existing) {
        skippedMembers += 1
      } else {
        await tx.classMember.update({
          where: { id: member.id },
          data: { accountId: targetUserId }
        })
      }
    }
    moved.classMembers = sourceMembers.length - skippedMembers
    skipped.classMembers = skippedMembers

    // 知豆：余额转入目标账号并写双方流水
    if (source.zhidou > 0) {
      const targetZhidou = target.zhidou + source.zhidou
      await tx.user.update({ where: { id: targetUserId }, data: { zhidou: targetZhidou } })
      await tx.zhiDouLedger.create({
        data: {
          accountId: targetUserId,
          actorId,
          delta: source.zhidou,
          balanceAfter: targetZhidou,
          reason: 'gift',
          note: `账号合并转入（来源 ${source.username}）`
        }
      })
      await tx.user.update({ where: { id: sourceUserId }, data: { zhidou: 0 } })
      await tx.zhiDouLedger.create({
        data: {
          accountId: sourceUserId,
          actorId,
          delta: -source.zhidou,
          balanceAfter: 0,
          reason: 'deduct',
          note: `账号合并转出至 ${target.username}`
        }
      })
      moved.zhidou = source.zhidou
    }

    // AI 点数钱包：余额相加，流水历史迁到目标账号
    const sourceWallet = await tx.creditWallet.findUnique({
      where: { accountId: sourceUserId }
    })
    if (sourceWallet) {
      await tx.creditLedger.updateMany({
        where: { accountId: sourceUserId },
        data: { accountId: targetUserId }
      })
      if (sourceWallet.balance > 0) {
        await tx.creditWallet.upsert({
          where: { accountId: targetUserId },
          create: { accountId: targetUserId, balance: sourceWallet.balance },
          update: { balance: { increment: sourceWallet.balance } }
        })
        await tx.creditLedger.create({
          data: {
            accountId: targetUserId,
            delta: sourceWallet.balance,
            reason: 'adjust',
            metadata: { mergeFromUserId: sourceUserId, mergeFromUsername: source.username }
          }
        })
        moved.creditBalance = sourceWallet.balance
      }
      await tx.creditWallet.delete({ where: { accountId: sourceUserId } })
    }

    // 联系方式 / 微信身份：目标缺失时迁移，避免来源账号停用后仍占用唯一标识
    const sourceClear: Prisma.UserUpdateInput = {}
    const targetIdentity: Prisma.UserUpdateInput = {}
    let movedIdentifiers = 0
    if (!target.phone && source.phone) {
      sourceClear.phone = null
      targetIdentity.phone = source.phone
      if (target.isGuest) targetIdentity.isGuest = false
      movedIdentifiers += 1
    }
    const identityFields: Array<
      'wxOpenId' | 'wxOaOpenId' | 'wxWebOpenId' | 'wxUnionId'
    > = ['wxOpenId', 'wxOaOpenId', 'wxWebOpenId', 'wxUnionId']
    for (const field of identityFields) {
      if (!target[field] && source[field]) {
        sourceClear[field] = null
        targetIdentity[field] = source[field]
        movedIdentifiers += 1
      }
    }
    if (!target.wxNickname && source.wxNickname) {
      targetIdentity.wxNickname = source.wxNickname
      movedIdentifiers += 1
    }
    if (!target.wxAvatarUrl && source.wxAvatarUrl) {
      targetIdentity.wxAvatarUrl = source.wxAvatarUrl
      movedIdentifiers += 1
    }
    if (
      source.wxProfileUpdatedAt &&
      (!target.wxProfileUpdatedAt || source.wxProfileUpdatedAt > target.wxProfileUpdatedAt)
    ) {
      targetIdentity.wxProfileUpdatedAt = source.wxProfileUpdatedAt
    }
    if (
      source.lastLoginAt &&
      (!target.lastLoginAt || source.lastLoginAt > target.lastLoginAt)
    ) {
      targetIdentity.lastLoginAt = source.lastLoginAt
      targetIdentity.lastLoginSource = source.lastLoginSource
    }
    if (Object.keys(sourceClear).length > 0) {
      await tx.user.update({ where: { id: sourceUserId }, data: sourceClear })
    }
    moved.identifiers = movedIdentifiers

    // 最近支付时间取较晚者
    const lastPaidAt =
      source.lastPaidAt && (!target.lastPaidAt || source.lastPaidAt > target.lastPaidAt)
        ? source.lastPaidAt
        : target.lastPaidAt
    await tx.user.update({
      where: { id: targetUserId },
      data: {
        ...targetIdentity,
        lastPaidAt,
        ...(target.adminNote || source.adminNote
          ? {
              adminNote: [target.adminNote, source.adminNote ? `合并自 ${source.username}: ${source.adminNote}` : '']
                .filter(Boolean)
                .join('\n')
                .slice(0, 1000)
            }
          : {})
      }
    })

    await tx.user.update({
      where: { id: sourceUserId },
      data: {
        disabledAt: source.disabledAt || new Date(),
        disabledReason: `账号已合并到 ${target.username}`,
        mergedIntoId: targetUserId,
        activeLearnerId: null
      }
    })
  })

  await revokeAllSessions(sourceUserId)
  await ensureActiveLearner(targetUserId)
  await Promise.all([invalidatePermissionCache(targetUserId), dropUserCache(targetUserId)])
  await Promise.all([
    invalidateAccountRuntime(targetUserId),
    invalidateAccountRuntime(sourceUserId, { clearLearnerMappings: true })
  ])
  return { sourceUserId, targetUserId, moved, skipped }
}
