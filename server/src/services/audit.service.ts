import prisma from '../prisma/client'
import { addDaysToKey, startOfDayKey } from '../utils/date-key'

export interface AuditInput {
  actorId?: string
  action: string
  target?: string
  detail?: Record<string, unknown>
  ip?: string
}

export interface AdminAuditListQuery {
  page?: number
  limit?: number
  q?: string
  action?: string
  actorId?: string
  target?: string
  from?: string
  to?: string
}

/** 记录管理端写操作；失败只影响审计，不阻断业务。 */
export async function auditAdminAction(input: AuditInput): Promise<void> {
  try {
    await prisma.adminAuditLog.create({
      data: {
        actorId: input.actorId,
        action: input.action,
        target: String(input.target || '').slice(0, 200),
        detail: (input.detail || {}) as object,
        ip: String(input.ip || '').slice(0, 80)
      }
    })
  } catch (error) {
    console.error('[audit] failed to record admin action:', error)
  }
}

export async function listAdminAudit(
  query: AdminAuditListQuery | number = {},
  legacyLimit = 50
) {
  const input: AdminAuditListQuery = typeof query === 'number' ? { page: query, limit: legacyLimit } : query
  const page = Math.max(1, Math.trunc(Number(input.page) || 1))
  const limit = Math.min(200, Math.max(1, Math.trunc(Number(input.limit) || 50)))
  const skip = (page - 1) * limit
  const filters: Array<Record<string, unknown>> = []
  if (input.action && input.action.trim()) filters.push({ action: input.action.trim() })
  if (input.actorId && input.actorId.trim()) filters.push({ actorId: input.actorId.trim() })
  if (input.target && input.target.trim()) {
    filters.push({ target: { contains: input.target.trim(), mode: 'insensitive' } })
  }
  if (input.q && input.q.trim()) {
    const q = input.q.trim()
    filters.push({
      OR: [
        { action: { contains: q, mode: 'insensitive' } },
        { target: { contains: q, mode: 'insensitive' } },
        { actor: { username: { contains: q, mode: 'insensitive' } } }
      ]
    })
  }
  if (input.from) filters.push({ createdAt: { gte: startOfDayKey(input.from) } })
  if (input.to) {
    filters.push({ createdAt: { lt: startOfDayKey(addDaysToKey(input.to, 1)) } })
  }
  const where = filters.length > 0 ? { AND: filters } : {}
  const [total, rows, actionGroups] = await Promise.all([
    prisma.adminAuditLog.count({ where }),
    prisma.adminAuditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
      include: { actor: { select: { username: true } } }
    }),
    prisma.adminAuditLog.groupBy({
      by: ['action'],
      orderBy: { action: 'asc' }
    })
  ])
  return {
    total,
    page,
    limit,
    actions: actionGroups.map(row => row.action),
    items: rows.map(row => ({
      id: row.id,
      actorId: row.actorId,
      actor: row.actor?.username || '',
      action: row.action,
      target: row.target,
      detail: row.detail,
      ip: row.ip,
      createdAt: row.createdAt
    }))
  }
}
