import prisma from '../prisma/client'
import { generateClassCode, isVipActive } from './class-logic'
import { isClassCapacityTier } from './class-packages'
import { listClassCapacityOrders, listClassVipCodeOrders } from './class.service'

export interface AdminClassGroupRow {
  id: string
  name: string
  inviteCode: string
  capacity: number
  vipMonthQuota: number
  vipYearQuota: number
  memberCount: number
  ownerId: string
  ownerUsername: string
  ownerDisplayName: string
  ownerEnabled: boolean
  createdAt: Date
}

export interface AdminClassCapacityCodeRow {
  id: string
  code: string
  groupId: string
  groupName: string
  ownerUsername: string
  members: number
  status: string
  createdBy: string
  createdByName: string
  createdAt: Date
  redeemedBy: string | null
  redeemedByName: string | null
  redeemedAt: Date | null
}

/** 后台生成班级扩容码：只能选已配置的扩容档位，必须绑定班级，并写入记录。 */
export async function createClassCapacityCode(adminId: string, groupId: string, members: number) {
  if (!isClassCapacityTier(members)) throw new Error('INVALID_CAPACITY_TIER')
  const group = await prisma.classGroup.findUnique({ where: { id: groupId }, select: { id: true } })
  if (!group) throw new Error('GROUP_NOT_FOUND')

  let code = ''
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateClassCode(10)
    const exists = await prisma.classCapacityCode.findUnique({
      where: { code: candidate },
      select: { id: true }
    })
    if (!exists) {
      code = candidate
      break
    }
  }
  if (code.length === 0) throw new Error('CODE_GENERATION_FAILED')

  const created = await prisma.classCapacityCode.create({
    data: { code, groupId, members, createdBy: adminId }
  })
  return {
    id: created.id,
    code: created.code,
    groupId: created.groupId,
    members: created.members,
    status: created.status,
    createdBy: created.createdBy,
    createdAt: created.createdAt,
    redeemedBy: created.redeemedBy,
    redeemedAt: created.redeemedAt
  }
}

/** 后台扩容码记录（最近 100 条），含班级/群主/生成人/兑换人用户名。 */
export async function listClassCapacityCodes(take = 100): Promise<AdminClassCapacityCodeRow[]> {
  const rows = await prisma.classCapacityCode.findMany({
    orderBy: { createdAt: 'desc' },
    take,
    include: {
      group: { include: { owner: { select: { username: true } } } }
    }
  })
  const userIds = [
    ...new Set(
      rows.flatMap(row => [row.createdBy, row.redeemedBy]).filter((value): value is string => !!value)
    )
  ]
  const users =
    userIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, username: true }
        })
      : []
  const names = new Map(users.map(user => [user.id, user.username]))
  return rows.map(row => ({
    id: row.id,
    code: row.code,
    groupId: row.groupId,
    groupName: row.group.name,
    ownerUsername: row.group.owner.username,
    members: row.members,
    status: row.status,
    createdBy: row.createdBy,
    createdByName: names.get(row.createdBy) || row.createdBy,
    createdAt: row.createdAt,
    redeemedBy: row.redeemedBy,
    redeemedByName: row.redeemedBy ? names.get(row.redeemedBy) || row.redeemedBy : null,
    redeemedAt: row.redeemedAt
  }))
}

async function activeMemberCounts(groupIds: string[]): Promise<Map<string, number>> {
  if (groupIds.length === 0) return new Map()
  const rows = await prisma.classMember.groupBy({
    by: ['groupId'],
    where: { groupId: { in: groupIds }, removedAt: null },
    _count: { _all: true }
  })
  return new Map(rows.map(row => [row.groupId, row._count._all]))
}

export async function searchClassGroups(q: string): Promise<AdminClassGroupRow[]> {
  const query = q.trim()
  const where =
    query.length > 0
      ? {
          OR: [
            { name: { contains: query, mode: 'insensitive' as const } },
            { inviteCode: { contains: query.toUpperCase(), mode: 'insensitive' as const } },
            { owner: { username: { contains: query, mode: 'insensitive' as const } } },
            { owner: { displayName: { contains: query, mode: 'insensitive' as const } } }
          ]
        }
      : {}
  const groups = await prisma.classGroup.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: {
      owner: {
        select: { id: true, username: true, displayName: true, classOwnerEnabled: true }
      }
    }
  })
  const counts = await activeMemberCounts(groups.map(group => group.id))
  return groups.map(group => ({
    id: group.id,
    name: group.name,
    inviteCode: group.inviteCode,
    capacity: group.capacity,
    vipMonthQuota: group.vipMonthQuota,
    vipYearQuota: group.vipYearQuota,
    memberCount: counts.get(group.id) ?? 0,
    ownerId: group.owner.id,
    ownerUsername: group.owner.username,
    ownerDisplayName: group.owner.displayName || group.owner.username,
    ownerEnabled: group.owner.classOwnerEnabled,
    createdAt: group.createdAt
  }))
}

export async function getClassGroupAdmin(id: string) {
  const group = await prisma.classGroup.findUnique({
    where: { id },
    include: {
      owner: {
        select: { id: true, username: true, displayName: true, classOwnerEnabled: true }
      }
    }
  })
  if (!group) throw new Error('GROUP_NOT_FOUND')
  const [members, codes, capacityOrders, capacityCodes, vipCodeOrders] = await Promise.all([
    prisma.classMember.findMany({
      where: { groupId: id, removedAt: null },
      orderBy: { joinedAt: 'asc' },
      include: { account: { select: { username: true, displayName: true } } }
    }),
    prisma.classVipCode.findMany({
      where: { groupId: id },
      orderBy: { createdAt: 'desc' },
      include: { member: { include: { account: { select: { username: true } } } } }
    }),
    listClassCapacityOrders(id),
    prisma.classCapacityCode.findMany({
      where: { groupId: id },
      orderBy: { createdAt: 'desc' }
    }),
    listClassVipCodeOrders(id)
  ])
  const now = new Date()
  return {
    group: {
      id: group.id,
      name: group.name,
      inviteCode: group.inviteCode,
      capacity: group.capacity,
      vipMonthQuota: group.vipMonthQuota,
      vipYearQuota: group.vipYearQuota,
      memberCount: members.length
    },
    owner: {
      id: group.owner.id,
      username: group.owner.username,
      displayName: group.owner.displayName || group.owner.username,
      classOwnerEnabled: group.owner.classOwnerEnabled
    },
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
      createdBy: row.createdBy,
      createdAt: row.createdAt,
      redeemedBy: row.redeemedBy,
      redeemedAt: row.redeemedAt
    })),
    vipCodeOrders,
    createdAt: group.createdAt
  }
}

export async function updateClassGroupAdmin(
  id: string,
  patch: { capacity?: number; vipMonthQuota?: number; vipYearQuota?: number }
) {
  const existing = await prisma.classGroup.findUnique({ where: { id }, select: { id: true } })
  if (!existing) throw new Error('GROUP_NOT_FOUND')
  const data: { capacity?: number; vipMonthQuota?: number; vipYearQuota?: number } = {}
  if (patch.capacity !== undefined) data.capacity = patch.capacity
  if (patch.vipMonthQuota !== undefined) data.vipMonthQuota = patch.vipMonthQuota
  if (patch.vipYearQuota !== undefined) data.vipYearQuota = patch.vipYearQuota
  const group = await prisma.classGroup.update({ where: { id }, data })
  const counts = await activeMemberCounts([id])
  return {
    id: group.id,
    name: group.name,
    inviteCode: group.inviteCode,
    capacity: group.capacity,
    vipMonthQuota: group.vipMonthQuota,
    vipYearQuota: group.vipYearQuota,
    memberCount: counts.get(id) ?? 0
  }
}
