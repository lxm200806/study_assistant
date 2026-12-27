import { Request, Response, NextFunction, RequestHandler } from 'express'
import prisma from '../prisma/client'

export type AdminRole = 'super_admin' | 'ops' | 'support' | 'finance'

export const ADMIN_ROLES: AdminRole[] = ['super_admin', 'ops', 'support', 'finance']

export function normalizeAdminRole(value?: string | null): AdminRole {
  if (value === 'super_admin' || value === 'ops' || value === 'support' || value === 'finance') {
    return value
  }
  return 'support'
}

declare global {
  namespace Express {
    interface Request {
      isAdmin?: boolean
      adminRole?: AdminRole
    }
  }
}

function normalizeIp(value?: string | null): string {
  return String(value || '').trim().replace(/^::ffff:/, '')
}

function allowedAdminIps(): string[] {
  return (process.env.ADMIN_IP_ALLOWLIST || '')
    .split(',')
    .map(item => normalizeIp(item))
    .filter(Boolean)
}

export async function adminMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!req.userId) {
    return res.status(401).json({ error: 'Unauthorized' })
  }

  const allowlist = allowedAdminIps()
  if (allowlist.length > 0) {
    const ip = normalizeIp(req.ip || req.socket?.remoteAddress)
    if (!allowlist.includes(ip)) {
      return res.status(403).json({
        success: false,
        error: '当前 IP 不在管理后台白名单内',
        code: 'ADMIN_IP_FORBIDDEN'
      })
    }
  }

  const user = await prisma.user.findUnique({
    where: { id: req.userId },
    select: { isAdmin: true, adminRole: true }
  })

  if (!user?.isAdmin) {
    return res.status(403).json({ error: 'Admin access required', code: 'ADMIN_REQUIRED' })
  }

  req.isAdmin = true
  req.adminRole = normalizeAdminRole(user.adminRole)
  next()
}

/** 路由级管理员角色门禁；super_admin 拥有全部权限。 */
export function requireAdminRole(...roles: AdminRole[]): RequestHandler {
  return (req, res, next) => {
    const role = req.adminRole
    if (role === 'super_admin' || (role != null && roles.includes(role))) {
      next()
      return
    }
    res.status(403).json({
      success: false,
      error: '当前管理员角色无权执行此操作',
      code: 'ADMIN_ROLE_FORBIDDEN'
    })
  }
}
