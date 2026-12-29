import { invalidateAccountRuntime } from './account-runtime.service'
import prisma from '../prisma/client'
import { invalidatePermissionCache } from '../entitlements/entitlement.service'
import {
  CLASS_CAPACITY_PLAN_PREFIX,
  CLASS_VIP_CODE_DAYS,
  CLASS_VIP_CODE_PLAN_PREFIX,
  classVipCodeTypeFromPlan,
  parseClassCapacityMembers,
  type ClassVipCodeType
} from './class-packages'
import {
  extendVipExpiry,
  generateInviteCode,
  generateVipCode,
  isVipActive,
  normalizeClassCode
} from './class-logic'
import { getClassDefaultCapacity, getClassDefaultGroupQuota } from './settings.service'

/** 班级 VIP 权限来源标记，挂在 EntitlementGrant.sourceType 上 */
export const CLASS_VIP_SOURCE = 'class_vip'
/** 班级 VIP 复用普通 VIP 的权限集合 */
export const CLASS_VIP_SOURCE_PLAN = 'english_core_month'

export interface ClassGroupSummary {
  id: string
  name: string
  inviteCode: string
  capacity: number
  memberCount: number
  vipMonthQuota: number
  vipYearQuota: number
}

export interface ClassMembershipSummary {
  id: string
  groupId: string
  groupName: string
  ownerUsername: string
  ownerDisplayName: string
  joinedAt: Date
  vipActive: boolean
  vipExpiresAt: Date | null
}

export interface ClassMeData {
  ownerEnabled: boolean
  ownedGroups: ClassGroupSummary[]
  /// 可创建班级数量上限（用户单独额度优先，否则用全局默认）
  groupLimit: number
  groupUsed: number
  memberships: ClassMembershipSummary[]
}

export interface ClassMemberView {
  id: string
  accountId: string
  username: string
  displayName: string
  joinedAt: Date
  vipActive: boolean
  vipExpiresAt: Date | null
}

export interface ClassVipCodeView {
  id: string
  code: string
  memberId: string
  memberUsername: string
  days: number
  status: string
  createdAt: Date
  redeemedAt: Date | null
}

export interface ClassCapacityOrderView {
  id: string
  planCode: string
  members: number
  amountCents: number
  status: string
  createdAt: Date
  paidAt: Date | null
}

export interface ClassVipCodeOrderView {
  id: string
  planCode: string
  type: ClassVipCodeType
  quantity: number
  amountCents: number
  status: string
  createdAt: Date
  paidAt: Date | null
}

export interface ClassCapacityCodeView {
  id: string
  code: string
  groupId: string
  members: number
  status: string
  createdAt: Date
  redeemedAt: Date | null
}

export interface OwnedClassGroupData {
  group: ClassGroupSummary
  ownerEnabled: boolean
  members: ClassMemberView[]
  codes: ClassVipCodeView[]
  capacityOrders: ClassCapacityOrderView[]
  capacityCodes: ClassCapacityCodeView[]
  vipCodeOrders: ClassVipCodeOrderView[]
  purchasedCapacityMembers: number[]
}

export async function listClassVipCodeOrders(groupId: string): Promise<ClassVipCodeOrderView[]> {
  const orders = await prisma.paymentOrder.findMany({
    where: { classGroupId: groupId, planCode: { startsWith: CLASS_VIP_CODE_PLAN_PREFIX } },
    orderBy: { createdAt: 'desc' },
    take: 20,
    select: {
      id: true,
      planCode: true,
      classVipQuantity: true,
      amountCents: true,
      status: true,
      createdAt: true,
      paidAt: true
    }
  })
  return orders.map(order => ({
    id: order.id,
    planCode: order.planCode,
    type: classVipCodeTypeFromPlan(order.planCode) ?? 'month',
    quantity: order.classVipQuantity ?? 1,
    amountCents: order.amountCents,
    status: order.status,
    createdAt: order.createdAt,
    paidAt: order.paidAt
  }))
}

export async function listClassCapacityOrders(groupId: string): Promise<ClassCapacityOrderView[]> {
  const orders = await prisma.paymentOrder.findMany({
    where: { classGroupId: groupId, planCode: { startsWith: CLASS_CAPACITY_PLAN_PREFIX } },
    orderBy: { createdAt: 'desc' },
    take: 20,
    select: {
      id: true,
      planCode: true,
      amountCents: true,
      status: true,
      createdAt: true,
      paidAt: true
    }
  })
  return orders.map(order => ({
    id: order.id,
    planCode: order.planCode,
    members: parseClassCapacityMembers(order.planCode) ?? 0,
    amountCents: order.amountCents,
    status: order.status,
    createdAt: order.createdAt,
    paidAt: order.paidAt
  }))
}

/** 已购买且未全额退款的扩容档位名额（每个档位每班只能买一次）。 */
export async function listPurchasedCapacityMembers(groupId: string): Promise<number[]> {
  const orders = await prisma.paymentOrder.findMany({
    where: {
      classGroupId: groupId,
      planCode: { startsWith: CLASS_CAPACITY_PLAN_PREFIX },
      status: 'paid'
    },
    select: { planCode: true, amountCents: true, refundedCents: true }
  })
  const members = new Set<number>()
  for (const order of orders) {
    if (order.refundedCents >= order.amountCents) continue
    const count = parseClassCapacityMembers(order.planCode)
    if (count != null) members.add(count)
  }
  return [...members].sort((a, b) => a - b)
}

function toGroupSummary(
  group: {
    id: string
    name: string
    inviteCode: string
    capacity: number
    vipMonthQuota: number
    vipYearQuota: number
  },
  memberCount: number
): ClassGroupSummary {
  return {
    id: group.id,
    name: group.name,
    inviteCode: group.inviteCode,
    capacity: group.capacity,
    memberCount,
    vipMonthQuota: group.vipMonthQuota,
    vipYearQuota: group.vipYearQuota
  }
}

async function countActiveMembers(groupIds: string[]): Promise<Map<string, number>> {
  if (groupIds.length === 0) return new Map()
  const rows = await prisma.classMember.groupBy({
    by: ['groupId'],
    where: { groupId: { in: groupIds }, removedAt: null },
    _count: { _all: true }
  })
  return new Map(rows.map(row => [row.groupId, row._count._all]))
}

export async function getClassMe(accountId: string): Promise<ClassMeData> {
  const user = await prisma.user.findUnique({
    where: { id: accountId },
    select: { classOwnerEnabled: true, classGroupQuota: true }
  })
  if (!user) throw new Error('USER_NOT_FOUND')
  const [groups, memberships, defaultQuota] = await Promise.all([
    prisma.classGroup.findMany({
      where: { ownerId: accountId },
      orderBy: { createdAt: 'asc' }
    }),
    prisma.classMember.findMany({
      where: { accountId, removedAt: null },
      orderBy: { joinedAt: 'asc' },
      include: {
        group: {
          include: { owner: { select: { username: true, displayName: true } } }
        }
      }
    }),
    getClassDefaultGroupQuota()
  ])
  const counts = await countActiveMembers(groups.map(group => group.id))
  const now = new Date()
  return {
    ownerEnabled: user.classOwnerEnabled,
    ownedGroups: groups.map(group => toGroupSummary(group, counts.get(group.id) ?? 0)),
    groupLimit: user.classGroupQuota ?? defaultQuota,
    groupUsed: groups.length,
    memberships: memberships.map(member => ({
      id: member.id,
      groupId: member.groupId,
      groupName: member.group.name,
      ownerUsername: member.group.owner.username,
      ownerDisplayName: member.group.owner.displayName || member.group.owner.username,
      joinedAt: member.joinedAt,
      vipActive: isVipActive(member.vipExpiresAt, now),
      vipExpiresAt: member.vipExpiresAt
    }))
  }
}

export async function createClassGroup(accountId: string, name: string): Promise<ClassGroupSummary> {
  const user = await prisma.user.findUnique({
    where: { id: accountId },
    select: { classOwnerEnabled: true, classGroupQuota: true }
  })
  if (!user) throw new Error('USER_NOT_FOUND')
  if (!user.classOwnerEnabled) throw new Error('CLASS_OWNER_REQUIRED')
  const limit = user.classGroupQuota ?? (await getClassDefaultGroupQuota())
  const ownedCount = await prisma.classGroup.count({ where: { ownerId: accountId } })
  if (ownedCount >= limit) throw new Error('CLASS_GROUP_QUOTA_FULL')
  const trimmed = name.trim()
  if (trimmed.length === 0) throw new Error('INVALID_NAME')

  let inviteCode = ''
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateInviteCode()
    const exists = await prisma.classGroup.findUnique({
      where: { inviteCode: candidate },
      select: { id: true }
    })
    if (!exists) {
      inviteCode = candidate
      break
    }
  }
  if (inviteCode.length === 0) throw new Error('CODE_GENERATION_FAILED')

  const defaultCapacity = await getClassDefaultCapacity()
  const group = await prisma.classGroup.create({
    data: { ownerId: accountId, name: trimmed, inviteCode, capacity: defaultCapacity }
  })
  return toGroupSummary(group, 0)
}

export async function joinClassByInviteCode(
  accountId: string,
  rawCode: string
): Promise<ClassMembershipSummary> {
  const code = normalizeClassCode(rawCode)
  if (code.length === 0) throw new Error('INVITE_INVALID')
  const group = await prisma.classGroup.findUnique({
    where: { inviteCode: code },
    include: { owner: { select: { username: true, displayName: true } } }
  })
  if (!group) throw new Error('INVITE_INVALID')
  if (group.ownerId === accountId) throw new Error('OWN_GROUP_JOIN')

  const existing = await prisma.classMember.findUnique({
    where: { groupId_accountId: { groupId: group.id, accountId } }
  })
  if (existing != null && existing.removedAt == null) throw new Error('ALREADY_IN_CLASS')

  const now = new Date()
  const member = await prisma.$transaction(async tx => {
    const count = await tx.classMember.count({
      where: { groupId: group.id, removedAt: null }
    })
    if (count >= group.capacity) throw new Error('CLASS_FULL')
    if (existing != null) {
      return tx.classMember.update({
        where: { id: existing.id },
        data: { removedAt: null, joinedAt: now }
      })
    }
    return tx.classMember.create({
      data: { groupId: group.id, accountId, joinedAt: now }
    })
  })
  await invalidateAccountRuntime(accountId)
  return {
    id: member.id,
    groupId: group.id,
    groupName: group.name,
    ownerUsername: group.owner.username,
    ownerDisplayName: group.owner.displayName || group.owner.username,
    joinedAt: member.joinedAt,
    vipActive: isVipActive(member.vipExpiresAt, now),
    vipExpiresAt: member.vipExpiresAt
  }
}

/** 退出班级：软删除成员关系；已生效的班级 VIP 保留到期，未使用激活码作废。 */
export async function leaveClass(accountId: string, groupId: string) {
  const member = await prisma.classMember.findUnique({
    where: { groupId_accountId: { groupId, accountId } }
  })
  if (!member || member.removedAt != null) throw new Error('NOT_IN_CLASS')
  const now = new Date()
  await prisma.$transaction([
    prisma.classMember.update({
      where: { id: member.id },
      data: { removedAt: now }
    }),
    prisma.classVipCode.updateMany({
      where: { memberId: member.id, status: 'unused' },
      data: { status: 'revoked' }
    })
  ])
  await invalidateAccountRuntime(accountId)
  return {
    groupId,
    leftAt: now,
    vipActive: isVipActive(member.vipExpiresAt, now),
    vipExpiresAt: member.vipExpiresAt
  }
}

export async function getOwnedClassGroup(
  ownerId: string,
  groupId: string
): Promise<OwnedClassGroupData> {
  const group = await prisma.classGroup.findUnique({ where: { id: groupId } })
  if (!group) throw new Error('GROUP_NOT_FOUND')
  if (group.ownerId !== ownerId) throw new Error('GROUP_FORBIDDEN')

  const [owner, members, codes, capacityOrders, capacityCodes, vipCodeOrders, purchasedCapacityMembers] =
    await Promise.all([
      prisma.user.findUnique({
        where: { id: ownerId },
        select: { classOwnerEnabled: true }
      }),
      prisma.classMember.findMany({
        where: { groupId, removedAt: null },
        orderBy: { joinedAt: 'asc' },
        include: { account: { select: { username: true, displayName: true } } }
      }),
      prisma.classVipCode.findMany({
        where: { groupId },
        orderBy: { createdAt: 'desc' },
        include: {
          member: { include: { account: { select: { username: true } } } }
        }
      }),
      listClassCapacityOrders(groupId),
      prisma.classCapacityCode.findMany({
        where: { groupId },
        orderBy: { createdAt: 'desc' }
      }),
      listClassVipCodeOrders(groupId),
      listPurchasedCapacityMembers(groupId)
    ])
  const now = new Date()
  return {
    group: toGroupSummary(group, members.length),
    ownerEnabled: owner?.classOwnerEnabled === true,
    members: members.map(member => ({
      id: member.id,
      accountId: member.accountId,
      username: member.account.username,
      displayName: member.account.displayName || member.account.username,
      joinedAt: member.joinedAt,
      vipActive: isVipActive(member.vipExpiresAt, now),
      vipExpiresAt: member.vipExpiresAt
    })),
    codes: codes.map(code => ({
      id: code.id,
      code: code.code,
      memberId: code.memberId,
      memberUsername: code.member.account.username,
      days: code.days,
      status: code.status,
      createdAt: code.createdAt,
      redeemedAt: code.redeemedAt
    })),
    capacityOrders,
    capacityCodes: capacityCodes.map(row => ({
      id: row.id,
      code: row.code,
      groupId: row.groupId,
      members: row.members,
      status: row.status,
      createdAt: row.createdAt,
      redeemedAt: row.redeemedAt
    })),
    vipCodeOrders,
    purchasedCapacityMembers
  }
}

/** 群主输入后台发放的班级扩容码：绑定班级校验通过后增加容量，并记录兑换人/时间。 */
export async function redeemClassCapacityCode(ownerId: string, groupId: string, rawCode: string) {
  const group = await prisma.classGroup.findUnique({
    where: { id: groupId },
    select: { id: true, ownerId: true }
  })
  if (!group) throw new Error('GROUP_NOT_FOUND')
  if (group.ownerId !== ownerId) throw new Error('GROUP_FORBIDDEN')

  const code = normalizeClassCode(rawCode)
  if (code.length === 0) throw new Error('CAPACITY_CODE_INVALID')
  const row = await prisma.classCapacityCode.findUnique({ where: { code } })
  if (!row) throw new Error('CAPACITY_CODE_INVALID')
  if (row.status === 'redeemed') throw new Error('CAPACITY_CODE_USED')
  if (row.status !== 'unused') throw new Error('CAPACITY_CODE_INVALID')
  if (row.groupId !== groupId) throw new Error('CAPACITY_CODE_GROUP_MISMATCH')

  const now = new Date()
  const updated = await prisma.$transaction(async tx => {
    const marked = await tx.classCapacityCode.updateMany({
      where: { id: row.id, status: 'unused' },
      data: { status: 'redeemed', redeemedBy: ownerId, redeemedAt: now }
    })
    if (marked.count !== 1) throw new Error('CAPACITY_CODE_USED')
    return tx.classGroup.update({
      where: { id: groupId },
      data: { capacity: { increment: row.members } },
      select: { capacity: true }
    })
  })
  return {
    groupId,
    code: row.code,
    members: row.members,
    capacity: updated.capacity
  }
}

async function buildUniqueVipCode(): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateVipCode()
    const exists = await prisma.classVipCode.findUnique({
      where: { code: candidate },
      select: { id: true }
    })
    if (!exists) return candidate
  }
  throw new Error('CODE_GENERATION_FAILED')
}

export async function createClassVipCode(
  ownerId: string,
  groupId: string,
  input: { memberId: string; type: ClassVipCodeType }
) {
  const days = CLASS_VIP_CODE_DAYS[input.type]
  if (days == null) throw new Error('INVALID_VIP_CODE_TYPE')
  const group = await prisma.classGroup.findUnique({ where: { id: groupId } })
  if (!group) throw new Error('GROUP_NOT_FOUND')
  if (group.ownerId !== ownerId) throw new Error('GROUP_FORBIDDEN')
  const member = await prisma.classMember.findUnique({
    where: { id: input.memberId },
    select: { id: true, groupId: true, accountId: true, removedAt: true }
  })
  if (!member || member.groupId !== groupId || member.removedAt != null) {
    throw new Error('MEMBER_NOT_FOUND')
  }
  const code = await buildUniqueVipCode()
  const created = await prisma.$transaction(async tx => {
    const updated = await tx.classGroup.updateMany({
      where:
        input.type === 'month'
          ? { id: groupId, vipMonthQuota: { gt: 0 } }
          : { id: groupId, vipYearQuota: { gt: 0 } },
      data:
        input.type === 'month'
          ? { vipMonthQuota: { decrement: 1 } }
          : { vipYearQuota: { decrement: 1 } }
    })
    if (updated.count !== 1) throw new Error('NO_VIP_CODE_QUOTA')
    return tx.classVipCode.create({
      data: {
        code,
        groupId,
        memberId: member.id,
        accountId: member.accountId,
        days,
        createdBy: ownerId
      }
    })
  })
  return {
    id: created.id,
    code: created.code,
    memberId: created.memberId,
    memberUsername: '',
    days: created.days,
    status: created.status,
    createdAt: created.createdAt,
    redeemedAt: created.redeemedAt
  }
}

/** 兑换绑定的班级 VIP 码：延长该成员 VIP 到期，并重建其班级 VIP 授权。 */
export async function redeemClassVipCode(accountId: string, rawCode: string) {
  const code = normalizeClassCode(rawCode)
  if (code.length === 0) throw new Error('VIP_CODE_INVALID')
  const now = new Date()
  const planPermissions = await prisma.planPermission.findMany({
    where: { planCode: CLASS_VIP_SOURCE_PLAN },
    select: { permissionKey: true, limitValue: true, period: true }
  })
  if (planPermissions.length === 0) throw new Error('VIP_PLAN_NOT_READY')

  const outcome = await prisma.$transaction(async tx => {
    const row = await tx.classVipCode.findUnique({ where: { code } })
    if (!row) throw new Error('VIP_CODE_INVALID')
    if (row.status === 'redeemed') throw new Error('VIP_CODE_USED')
    if (row.status !== 'unused') throw new Error('VIP_CODE_INVALID')
    if (row.accountId !== accountId) throw new Error('VIP_CODE_FORBIDDEN')
    const member = await tx.classMember.findUnique({ where: { id: row.memberId } })
    if (
      !member ||
      member.removedAt != null ||
      member.accountId !== accountId ||
      member.groupId !== row.groupId
    ) {
      throw new Error('NOT_IN_CLASS')
    }
    const expiresAt = extendVipExpiry(member.vipExpiresAt, row.days, now)
    const updated = await tx.classVipCode.updateMany({
      where: { id: row.id, status: 'unused' },
      data: { status: 'redeemed', redeemedAt: now }
    })
    if (updated.count !== 1) throw new Error('VIP_CODE_USED')
    await tx.classMember.update({
      where: { id: member.id },
      data: {
        vipStartedAt: member.vipStartedAt ?? now,
        vipExpiresAt: expiresAt
      }
    })
    await tx.entitlementGrant.deleteMany({
      where: { accountId, sourceType: CLASS_VIP_SOURCE, sourceId: member.id }
    })
    await tx.entitlementGrant.createMany({
      data: planPermissions.map(permission => ({
        accountId,
        permissionKey: permission.permissionKey,
        sourceType: CLASS_VIP_SOURCE,
        sourceId: member.id,
        startsAt: now,
        endsAt: expiresAt,
        limitValue: permission.limitValue,
        period: permission.period,
        metadata: {
          source: CLASS_VIP_SOURCE,
          groupId: row.groupId,
          codeId: row.id,
          days: row.days
        }
      }))
    })
    return {
      groupId: row.groupId,
      memberId: member.id,
      days: row.days,
      vipExpiresAt: expiresAt
    }
  })
  await invalidatePermissionCache(accountId)
  await invalidateAccountRuntime(accountId)
  return { ...outcome, vipActive: true }
}

export async function removeClassMember(
  ownerId: string,
  groupId: string,
  memberId: string
) {
  const group = await prisma.classGroup.findUnique({ where: { id: groupId } })
  if (!group) throw new Error('GROUP_NOT_FOUND')
  if (group.ownerId !== ownerId) throw new Error('GROUP_FORBIDDEN')
  const member = await prisma.classMember.findUnique({ where: { id: memberId } })
  if (!member || member.groupId !== groupId || member.removedAt != null) {
    throw new Error('MEMBER_NOT_FOUND')
  }
  const now = new Date()
  if (isVipActive(member.vipExpiresAt, now)) throw new Error('VIP_ACTIVE_CANNOT_REMOVE')
  await prisma.$transaction([
    prisma.classMember.update({
      where: { id: member.id },
      data: { removedAt: now }
    }),
    prisma.classVipCode.updateMany({
      where: { memberId: member.id, status: 'unused' },
      data: { status: 'revoked' }
    })
  ])
  await invalidateAccountRuntime(member.accountId)
  return { id: member.id, removedAt: now }
}
