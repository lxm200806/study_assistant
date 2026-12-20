import { randomBytes } from 'crypto'
import prisma from '../prisma/client'
import { hashPassword, comparePassword } from '../utils/password'
import { LoginDto, RegisterDto, TokenResponse } from '../types'
import { assertRegisterSms } from './sms.service'
import { createChild, ensureActiveLearner, listChildren, setActiveLearner, type LearnerSummary } from './family.service'
import { todayKey } from '../utils/date-key'
import { isProduction, isRegisterSmsRequired } from '../config/env'
import {
  issueSessionTokens,
  rotateSessionTokens,
  type SessionContext
} from './auth-session.service'
import { writeVersionCache } from './auth-cache.service'
import { buildTotpUri, generateTotpSecret, verifyTotp } from '../utils/totp'

function normalizeSubject(value?: string | null) {
  return value === 'chinese' ? 'chinese' : 'english'
}

function normalizeRole(value?: string | null) {
  return value === 'student' ? 'student' : 'parent'
}

function toUserResponse(user: {
  id: string
  username: string
  isAdmin: boolean
  hasOnboarded?: boolean
  plan?: string
  activeSubject?: string
  displayName?: string | null
  activeLearnerId?: string | null
  activeRole?: string | null
  isGuest?: boolean
}, extras?: { children?: LearnerSummary[]; learner?: LearnerSummary | null }) {
  return {
    id: user.id,
    username: user.username,
    isAdmin: user.isAdmin,
    isGuest: user.isGuest === true,
    hasOnboarded: user.hasOnboarded ?? false,
    plan: user.plan ?? 'free',
    activeSubject: normalizeSubject(user.activeSubject),
    accountType: 'parent',
    displayName: user.displayName || user.username,
    activeLearnerId: extras?.learner?.id || user.activeLearnerId || null,
    activeRole: normalizeRole(user.activeRole),
    learner: extras?.learner || null,
    children: extras?.children || []
  }
}

async function withFamily(user: {
  id: string
  username: string
  isAdmin: boolean
  hasOnboarded?: boolean
  plan?: string
  activeSubject?: string
  displayName?: string | null
  activeLearnerId?: string | null
  activeRole?: string | null
  isGuest?: boolean
}) {
  const family = await ensureActiveLearner(user.id, user.activeLearnerId)
  return toUserResponse({ ...user, activeLearnerId: family.activeLearnerId }, family)
}

export async function register(
  dto: RegisterDto,
  context?: SessionContext
): Promise<TokenResponse> {
  const existingUser = await prisma.user.findUnique({
    where: { username: dto.username }
  })

  if (existingUser) {
    throw new Error('Username already exists')
  }

  // 短信验证码开关：REGISTER_REQUIRE_SMS=true 时强制要求手机号 + 验证码；
  // 默认关闭（短信审核未通过）：没传手机号就不做手机号/验证码校验；传了手机号仍验证验证码。
  if (isRegisterSmsRequired() && !dto.phone) {
    throw new Error('请输入正确的手机号')
  }
  let phone: string | null = null
  if (dto.phone) {
    const phoneTaken = await prisma.user.findUnique({
      where: { phone: dto.phone },
      select: { id: true }
    })
    if (phoneTaken) throw new Error('这个手机号已经注册')

    phone = await assertRegisterSms(dto.phone, dto.code ?? '')
  }
  const passwordHash = await hashPassword(dto.password)

  const user = await prisma.user.create({
    data: {
      username: dto.username,
      passwordHash,
      phone,
      isAdmin: false,
      activeRole: 'parent',
      displayName: dto.username
    }
  })

  const tokens = await issueSessionTokens(user, context)
  return {
    ...tokens,
    user: await withFamily(user)
  }
}

export async function login(dto: LoginDto, context?: SessionContext): Promise<TokenResponse> {
  const user = await prisma.user.findUnique({
    where: { username: dto.username }
  })

  if (!user) {
    throw new Error('Invalid credentials')
  }

  const isPasswordValid = await comparePassword(dto.password, user.passwordHash)

  if (!isPasswordValid) {
    throw new Error('Invalid credentials')
  }

  if (user.twoFactorEnabled) {
    if (!dto.code) throw new Error('请输入两步验证码')
    if (!verifyTotp(user.twoFactorSecret || '', dto.code)) {
      throw new Error('两步验证码不正确')
    }
  }

  const tokens = await issueSessionTokens(user, context)
  return {
    ...tokens,
    user: await withFamily(user)
  }
}

export async function refreshToken(
  token: string,
  context?: SessionContext
): Promise<{ accessToken: string; refreshToken: string }> {
  return rotateSessionTokens(token, context)
}

export async function getProfile(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId }
  })

  if (!user) {
    throw new Error('User not found')
  }

  return withFamily(user)
}

export async function completeOnboarding(userId: string, subject?: string) {
  const activeSubject = subject === 'chinese' || subject === 'english' ? subject : undefined
  const user = await prisma.user.update({
    where: { id: userId },
    data: {
      hasOnboarded: true,
      ...(activeSubject ? { activeSubject } : {})
    }
  })
  return withFamily(user)
}

export async function setActiveSubject(userId: string, subject: string) {
  const activeSubject = normalizeSubject(subject)
  const user = await prisma.user.update({
    where: { id: userId },
    data: { activeSubject }
  })
  if (user.activeLearnerId) {
    await prisma.learner.updateMany({
      where: { id: user.activeLearnerId, accountId: userId },
      data: { activeSubject }
    })
  }
  return withFamily(user)
}

export async function setActiveRole(userId: string, role?: string, studentId?: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user) {
    throw new Error('无法切换角色')
  }

  if (role === 'parent') {
    const updated = await prisma.user.update({
      where: { id: userId },
      data: { activeRole: 'parent' }
    })
    return withFamily(updated)
  }

  if (role === 'student') {
    const family = await ensureActiveLearner(userId, studentId || user.activeLearnerId)
    const targetId = studentId || family.learner?.id
    if (!targetId) {
      throw new Error('请先添加学生')
    }
    await setActiveLearner(userId, targetId)
    const updated = await prisma.user.update({
      where: { id: userId },
      data: { activeRole: 'student', activeLearnerId: targetId }
    })
    return withFamily(updated)
  }

  throw new Error('请选择家长或学生角色')
}

async function exchangeWechatCode(code: string): Promise<string> {
  const trimmed = code.trim()
  if (trimmed.length === 0) throw new Error('Invalid wechat code')
  const appid = process.env.WECHAT_MP_APPID || 'wx32e635c32f59a0d1'
  const secret = process.env.WECHAT_MP_SECRET || ''
  if (secret.length === 0) {
    if (!isProduction() && process.env.WECHAT_LOGIN_STUB === 'true') {
      return `wx_${trimmed.slice(0, 16)}`
    }
    throw new Error('微信登录未配置')
  }
  const url = new URL('https://api.weixin.qq.com/sns/jscode2session')
  url.searchParams.set('appid', appid)
  url.searchParams.set('secret', secret)
  url.searchParams.set('js_code', trimmed)
  url.searchParams.set('grant_type', 'authorization_code')
  const response = await fetch(url)
  const body = (await response.json()) as { openid?: string; errmsg?: string }
  if (body.openid == null || body.openid.length === 0) {
    throw new Error(body.errmsg || '微信登录失败')
  }
  return body.openid
}

function guestUsername(openId: string): string {
  const tail = openId.replace(/[^a-zA-Z0-9]/g, '').slice(-12)
  return `guest_${tail.length > 0 ? tail : 'user'}`
}

/** 用小程序 code 换 OpenID。同一个 OpenID 始终回到同一个游客，不另开账号。 */
export async function wechatGuestLogin(code: string, context?: SessionContext) {
  const openId = await exchangeWechatCode(code)
  let user = await prisma.user.findUnique({ where: { wxOpenId: openId } })
  if (!user) {
    let username = guestUsername(openId)
    const taken = await prisma.user.findUnique({ where: { username }, select: { id: true } })
    if (taken) username = `${username}_${randomBytes(2).toString('hex')}`
    user = await prisma.user.create({
      data: {
        username,
        passwordHash: await hashPassword(randomBytes(24).toString('hex')),
        wxOpenId: openId,
        isGuest: true,
        hasOnboarded: true,
        activeRole: 'student',
        activeSubject: 'english',
        displayName: '游客'
      }
    })
    await createChild(user.id, '我')
    user = await prisma.user.findUniqueOrThrow({ where: { id: user.id } })
  } else {
    const kids = await listChildren(user.id)
    if (kids.length === 0) await createChild(user.id, '我')
    user = await prisma.user.findUniqueOrThrow({ where: { id: user.id } })
  }
  const tokens = await issueSessionTokens(user, context)
  return { ...tokens, user: await withFamily(user) }
}

export async function bindGuestPhone(userId: string, phone: string, code: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user) throw new Error('User not found')
  if (!user.isGuest) throw new Error('当前账号已绑定')
  const normalized = await assertRegisterSms(phone, code)
  const taken = await prisma.user.findUnique({ where: { phone: normalized }, select: { id: true } })
  if (taken && taken.id !== userId) throw new Error('这个手机号已经注册')
  const updated = await prisma.user.update({
    where: { id: userId },
    data: { phone: normalized, isGuest: false, zhidouGrantedOn: todayKey() }
  })
  return withFamily(updated)
}

export async function getTwoFactorStatus(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { isAdmin: true, twoFactorEnabled: true }
  })
  if (!user) throw new Error('User not found')
  return { isAdmin: user.isAdmin, enabled: user.twoFactorEnabled }
}

export async function setupTwoFactor(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user) throw new Error('User not found')
  if (!user.isAdmin) throw new Error('仅管理员可以开启两步验证')
  if (user.twoFactorEnabled) throw new Error('两步验证已开启')
  const secret = generateTotpSecret()
  await prisma.user.update({
    where: { id: userId },
    data: { twoFactorSecret: secret, twoFactorEnabled: false }
  })
  return {
    secret,
    otpauth: buildTotpUri(secret, user.username)
  }
}

export async function enableTwoFactor(userId: string, code: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user) throw new Error('User not found')
  if (!user.isAdmin) throw new Error('仅管理员可以开启两步验证')
  if (!user.twoFactorSecret) throw new Error('请先生成两步验证密钥')
  if (!verifyTotp(user.twoFactorSecret, code)) throw new Error('两步验证码不正确')
  await prisma.user.update({
    where: { id: userId },
    data: { twoFactorEnabled: true }
  })
  return { enabled: true }
}

export async function disableTwoFactor(userId: string, password: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user) throw new Error('User not found')
  if (!(await comparePassword(password, user.passwordHash))) throw new Error('密码不正确')
  await prisma.user.update({
    where: { id: userId },
    data: { twoFactorSecret: null, twoFactorEnabled: false }
  })
  return { enabled: false }
}

export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<{ reloginRequired: true }> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { passwordHash: true }
  })
  if (!user) throw new Error('User not found')
  if (!(await comparePassword(currentPassword, user.passwordHash))) {
    throw new Error('当前密码不正确')
  }
  if (await comparePassword(newPassword, user.passwordHash)) {
    throw new Error('新密码不能与当前密码相同')
  }

  const passwordHash = await hashPassword(newPassword)
  const revokedAt = new Date()
  const [updated] = await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: { passwordHash, tokenVersion: { increment: 1 } }
    }),
    prisma.authSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt }
    })
  ])
  // 改密后旧 access token 的 ver 立即失效
  await writeVersionCache(userId, updated.tokenVersion)
  return { reloginRequired: true }
}
