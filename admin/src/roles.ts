export type AdminRole = 'super_admin' | 'ops' | 'support' | 'finance'

export const ADMIN_ROLE_LABELS: Record<AdminRole, string> = {
  super_admin: '超级管理员',
  ops: '运营',
  support: '客服',
  finance: '财务'
}

export function normalizeRole(value?: string | null): AdminRole {
  if (value === 'super_admin' || value === 'ops' || value === 'support' || value === 'finance') {
    return value
  }
  return 'support'
}

export function roleLabel(value?: string | null): string {
  return ADMIN_ROLE_LABELS[normalizeRole(value)]
}

export function isSuperAdmin(role: AdminRole): boolean {
  return role === 'super_admin'
}

export function canManageUsers(role: AdminRole): boolean {
  return role === 'super_admin' || role === 'ops'
}

export function canManageFinance(role: AdminRole): boolean {
  return role === 'super_admin' || role === 'finance'
}

export function canManageOperations(role: AdminRole): boolean {
  return role === 'super_admin' || role === 'ops'
}

export function canManageFeedback(role: AdminRole): boolean {
  return role === 'super_admin' || role === 'ops' || role === 'support'
}

export function canReplyWechatService(role: AdminRole): boolean {
  return role === 'super_admin' || role === 'ops' || role === 'support'
}
