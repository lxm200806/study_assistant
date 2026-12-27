import type { Prisma } from '@prisma/client'
import prisma from '../prisma/client'

function mapFeedback(
  row: {
    id: string
    userId: string | null
    category: string
    content: string
    contact: string
    status: string
    adminNote: string
    createdAt: Date
    updatedAt: Date
    resolvedAt: Date | null
    user?: {
      id: string
      username: string
      displayName: string | null
      wxNickname: string | null
      phone: string | null
    } | null
  }
) {
  return {
    id: row.id,
    userId: row.userId,
    category: row.category,
    content: row.content,
    contact: row.contact,
    status: row.status,
    adminNote: row.adminNote,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    resolvedAt: row.resolvedAt,
    user: row.user
      ? {
          id: row.user.id,
          username: row.user.username,
          nickname: row.user.displayName || row.user.wxNickname || row.user.username,
          phone: row.user.phone
        }
      : null
  }
}

const userSelect = {
  id: true,
  username: true,
  displayName: true,
  wxNickname: true,
  phone: true
} as const

export async function createFeedback(
  userId: string,
  input: { category?: string; content: string; contact?: string }
) {
  const row = await prisma.feedback.create({
    data: {
      userId,
      category: String(input.category || 'other'),
      content: String(input.content || '').trim(),
      contact: String(input.contact || '').trim()
    },
    include: { user: { select: userSelect } }
  })
  return mapFeedback(row)
}

export async function listMyFeedback(userId: string) {
  const rows = await prisma.feedback.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 20
  })
  return rows.map(row => mapFeedback(row))
}

export async function listAdminFeedback(input: {
  q?: string
  status?: string
  page?: number
  limit?: number
}) {
  const status = String(input.status || 'all')
  const query = String(input.q || '').trim()
  const page = Math.max(1, Math.trunc(Number(input.page) || 1))
  const limit = Math.min(100, Math.max(1, Math.trunc(Number(input.limit) || 20)))
  const where: Prisma.FeedbackWhereInput = {
    ...(status !== 'all' ? { status } : {}),
    ...(query
      ? {
          OR: [
            { content: { contains: query, mode: 'insensitive' } },
            { contact: { contains: query, mode: 'insensitive' } },
            { user: { username: { contains: query, mode: 'insensitive' } } },
            { user: { displayName: { contains: query, mode: 'insensitive' } } },
            { user: { phone: { contains: query, mode: 'insensitive' } } }
          ]
        }
      : {})
  }
  const [total, rows, statusGroups] = await Promise.all([
    prisma.feedback.count({ where }),
    prisma.feedback.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
      include: { user: { select: userSelect } }
    }),
    prisma.feedback.groupBy({ by: ['status'], _count: { _all: true } })
  ])
  const counts: Record<string, number> = {}
  for (const group of statusGroups) counts[group.status] = group._count._all
  return {
    total,
    page,
    limit,
    counts,
    items: rows.map(mapFeedback)
  }
}

export async function updateAdminFeedback(
  id: string,
  input: { status?: string; adminNote?: string }
) {
  const existing = await prisma.feedback.findUnique({ where: { id } })
  if (!existing) return null
  const data: Prisma.FeedbackUpdateInput = {}
  if (input.status !== undefined) {
    data.status = input.status
    if (input.status === 'resolved' || input.status === 'closed') {
      data.resolvedAt = existing.resolvedAt || new Date()
    } else {
      data.resolvedAt = null
    }
  }
  if (input.adminNote !== undefined) data.adminNote = input.adminNote
  const row = await prisma.feedback.update({
    where: { id },
    data,
    include: { user: { select: userSelect } }
  })
  return mapFeedback(row)
}
