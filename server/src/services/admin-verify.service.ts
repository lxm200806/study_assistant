import prisma from '../prisma/client'
import { comparePassword } from '../utils/password'
import { verifyTotp } from '../utils/totp'

export type AdminVerifyResult =
  | { ok: true; id: string }
  | { ok: false; status: number; error: string; code: string }

/** 高危财务/合并操作二次校验：管理员密码；开启了两步验证则同时校验 6 位验证码。 */
export async function verifyAdminSensitiveAction(
  userId: string,
  password: string,
  code?: string | null
): Promise<AdminVerifyResult> {
  const admin = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      isAdmin: true,
      passwordHash: true,
      twoFactorEnabled: true,
      twoFactorSecret: true
    }
  })
  if (!admin?.isAdmin) {
    return { ok: false, status: 403, error: 'Admin access required', code: 'ADMIN_REQUIRED' }
  }
  if (!(await comparePassword(String(password ?? ''), admin.passwordHash))) {
    return { ok: false, status: 400, error: '管理员密码不正确', code: 'INVALID_ADMIN_PASSWORD' }
  }
  if (admin.twoFactorEnabled) {
    const value = String(code ?? '').trim()
    if (!/^\d{6}$/.test(value) || !verifyTotp(admin.twoFactorSecret || '', value)) {
      return { ok: false, status: 400, error: '两步验证码不正确', code: 'INVALID_TWO_FACTOR_CODE' }
    }
  } else if (/^(1|true|yes|on)$/i.test(String(process.env.ADMIN_SENSITIVE_REQUIRE_2FA || '').trim())) {
    return {
      ok: false,
      status: 400,
      error: '财务/高危操作要求先开启管理员两步验证',
      code: 'TWO_FACTOR_REQUIRED'
    }
  }
  return { ok: true, id: admin.id }
}
