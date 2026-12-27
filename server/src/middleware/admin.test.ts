import { describe, expect, it, vi } from 'vitest'
import type { NextFunction, Request, Response } from 'express'
import { normalizeAdminRole, requireAdminRole } from './admin'

function runGuard(
  guard: ReturnType<typeof requireAdminRole>,
  role: Request['adminRole']
): { status: number; code?: string; nextCalled: boolean } {
  const json = vi.fn()
  const status = vi.fn(() => ({ json }))
  const res = { status } as unknown as Response
  const next = vi.fn() as unknown as NextFunction
  const req = { adminRole: role } as Request
  guard(req, res, next)
  if (next.mock.calls.length > 0) return { status: 200, nextCalled: true }
  const statusCode = Number(status.mock.calls[0]?.[0] || 0)
  const payload = json.mock.calls[0]?.[0] as { code?: string } | undefined
  return { status: statusCode, code: payload?.code, nextCalled: false }
}

describe('admin 角色中间件', () => {
  it('normalizeAdminRole 对未知值回退为最小权限 support', () => {
    expect(normalizeAdminRole('super_admin')).toBe('super_admin')
    expect(normalizeAdminRole('ops')).toBe('ops')
    expect(normalizeAdminRole('support')).toBe('support')
    expect(normalizeAdminRole('finance')).toBe('finance')
    expect(normalizeAdminRole('hacker')).toBe('support')
    expect(normalizeAdminRole(null)).toBe('support')
  })

  it('requireAdminRole 允许 super_admin 通过且放行指定角色', () => {
    const guard = requireAdminRole('super_admin', 'finance')
    expect(runGuard(guard, 'super_admin').nextCalled).toBe(true)
    expect(runGuard(guard, 'finance').nextCalled).toBe(true)
    expect(runGuard(guard, 'ops').nextCalled).toBe(false)
    expect(runGuard(guard, 'support').nextCalled).toBe(false)
  })

  it('未设置角色时拒绝并返回 ADMIN_ROLE_FORBIDDEN', () => {
    const guard = requireAdminRole('super_admin', 'ops')
    const result = runGuard(guard, undefined)
    expect(result.nextCalled).toBe(false)
    expect(result.status).toBe(403)
    expect(result.code).toBe('ADMIN_ROLE_FORBIDDEN')
  })
})
