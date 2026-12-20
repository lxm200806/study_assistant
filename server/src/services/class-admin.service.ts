import prisma from '../prisma/client'
import { isVipActive } from './class-logic'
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
  const [members, codes, capacityOrders, vipCodeOrders] = await Promise.all([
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
