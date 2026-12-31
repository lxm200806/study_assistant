import { invalidateAccountRuntime } from './account-runtime.service'
import { randomBytes } from 'crypto'
import prisma from '../prisma/client'
import { hashPassword, comparePassword } from '../utils/password'
import { LoginDto, RegisterDto, TokenResponse } from '../types'
import { assertPhoneLoginSms, assertRegisterSms } from './sms.service'
import { createChild, ensureActiveLearner, listChildren, setActiveLearner, type LearnerSummary } from './family.service'
import { todayKey } from '../utils/date-key'
import { isProduction } from '../config/env'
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

function normalizeAdminRoleValue(value?: string | null) {
  if (value === 'super_admin' || value === 'ops' || value === 'support' || value === 'finance') {
    return value
  }
  return 'support'
}

/** 账号密码登录的来源：按 UA 区分手机网页和电脑网页。 */
function passwordLoginSource(context?: SessionContext): string {
  const ua = String(context?.userAgent || '')
  if (/Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua)) return 'mobile_web'
  return 'desktop_web'
}

/** 手机号验证码登录来源：与密码登录区分，便于后台展示。 */
function phoneLoginSource(context?: SessionContext): string {
  const ua = String(context?.userAgent || '')
  if (/Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua)) return 'phone_mobile'
  return 'phone_desktop'
}

/** 记录最近登录时间与来源；失败不影响登录。 */
async function recordUserLogin(userId: string, source: string): Promise<void> {
  try {
    await prisma.user.update({
      where: { id: userId },
      data: { lastLoginAt: new Date(), lastLoginSource: source }
    })
  } catch {
    // 登录来源只用于后台展示，写失败不阻断登录
  }
}

function toUserResponse(user: {
  id: string
  username: string
  isAdmin: boolean
  adminRole?: string | null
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
    adminRole: user.isAdmin ? normalizeAdminRoleValue(user.adminRole) : null,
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
  adminRole?: string | null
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

  // 注册一律要求手机号 + 短信验证码。
  if (!dto.phone) {
    throw new Error('请输入正确的手机号')
  }
  const phoneTaken = await prisma.user.findUnique({
    where: { phone: dto.phone },
    select: { id: true }
  })
  if (phoneTaken) throw new Error('这个手机号已经注册')

  const phone = await assertRegisterSms(dto.phone, dto.code ?? '')
  const passwordHash = await hashPassword(dto.password)

  const user = await prisma.user.create({
    data: {
      username: dto.username,
      passwordHash,
      phone,
      isAdmin: false,
      activeRole: 'parent',
      displayName: dto.username,
      lastLoginAt: new Date(),
      lastLoginSource: passwordLoginSource(context)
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

  if (user.disabledAt) {
    throw new Error('账号已被禁用，请联系管理员')
  }

  if (user.twoFactorEnabled) {
    if (!dto.code) throw new Error('请输入两步验证码')
    if (!verifyTotp(user.twoFactorSecret || '', dto.code)) {
      throw new Error('两步验证码不正确')
    }
  }

  // Login metadata is non-critical; do not make the token response wait for a
  // second database update under a login burst.
  void recordUserLogin(user.id, passwordLoginSource(context))
  const tokens = await issueSessionTokens(user, context)
  return {
    ...tokens,
    user: await withFamily(user)
  }
}

interface PhoneLoginLike {
  id: string
  username: string
  passwordHash: string
  isAdmin: boolean
  plan: string
  phone: string | null
  isGuest: boolean
  hasOnboarded: boolean
  activeSubject: string
  displayName: string | null
  activeLearnerId: string | null
  activeRole: string
  tokenVersion: number
  disabledAt: Date | null
  mergedIntoId: string | null
  twoFactorEnabled: boolean
}

/** 手机号 + 短信验证码登录（需先在登录页获取验证码）。 */
export async function loginWithPhone(
  phoneInput: string,
  code: string,
  context?: SessionContext
): Promise<TokenResponse> {
  const phone = await assertPhoneLoginSms(phoneInput, code)
  let user: PhoneLoginLike | null = await prisma.user.findUnique({ where: { phone } })
  if (!user) throw new Error('该手机号还没有注册')
  user = await resolveMergedAccount(user)
  if (user.disabledAt) throw new Error('账号已被禁用，请联系管理员')
  if (user.twoFactorEnabled) {
    throw new Error('该账号已开启两步验证，请使用用户名密码登录')
  }
  void recordUserLogin(user.id, phoneLoginSource(context))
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

export async function updateDisplayName(userId: string, displayName: string) {
  const trimmed = String(displayName || '').trim()
  if (trimmed.length < 1 || trimmed.length > 20) {
    throw new Error('请填写 1–20 个字的昵称')
  }
  const user = await prisma.user.update({
    where: { id: userId },
    data: { displayName: trimmed }
  })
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
    throw new Error('无法切换身份')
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
      throw new Error('请先添加学习者')
    }
    await setActiveLearner(userId, targetId)
    const updated = await prisma.user.update({
      where: { id: userId },
      data: { activeRole: 'student', activeLearnerId: targetId }
    })
    return withFamily(updated)
  }

  throw new Error('请选择家长或学习者身份')
}

interface WechatCodeIdentity {
  openid: string
  unionid: string | null
}

export async function exchangeWechatCode(code: string): Promise<WechatCodeIdentity> {
  const trimmed = code.trim()
  if (trimmed.length === 0) throw new Error('Invalid wechat code')
  const appid = process.env.WECHAT_MP_APPID || 'wx1168f8eb7a664106'
  const secret = process.env.WECHAT_MP_SECRET || ''
  if (secret.length === 0) {
    if (!isProduction() && process.env.WECHAT_LOGIN_STUB === 'true') {
      return { openid: `wx_${trimmed.slice(0, 16)}`, unionid: null }
    }
    throw new Error('微信登录未配置')
  }
  const url = new URL('https://api.weixin.qq.com/sns/jscode2session')
  url.searchParams.set('appid', appid)
  url.searchParams.set('secret', secret)
  url.searchParams.set('js_code', trimmed)
  url.searchParams.set('grant_type', 'authorization_code')
  const response = await fetch(url)
  const body = (await response.json()) as { openid?: string; unionid?: string; errmsg?: string }
  if (body.openid == null || body.openid.length === 0) {
    throw new Error(body.errmsg || '微信登录失败')
  }
  return {
    openid: body.openid,
    unionid: typeof body.unionid === 'string' && body.unionid.length > 0 ? body.unionid : null
  }
}

function guestUsername(openId: string): string {
  const tail = openId.replace(/[^a-zA-Z0-9]/g, '').slice(-12)
  return `guest_${tail.length > 0 ? tail : 'user'}`
}

export type WechatLoginSource = 'mp' | 'oa' | 'web'

export interface WechatIdentityInput {
  source: WechatLoginSource
  openid: string
  unionid?: string | null
  /** 微信授权返回的昵称/头像（snsapi_userinfo 或网站应用登录时可用） */
  nickname?: string | null
  avatarUrl?: string | null
}

function findUserByWechatOpenId(source: WechatLoginSource, openid: string) {
  if (source === 'oa') return prisma.user.findUnique({ where: { wxOaOpenId: openid } })
  if (source === 'web') return prisma.user.findUnique({ where: { wxWebOpenId: openid } })
  return prisma.user.findUnique({ where: { wxOpenId: openid } })
}

/** 被合并停用的旧账号：沿 mergedIntoId 找到最终保留的账号。 */
export async function resolveMergedAccount<T extends { mergedIntoId: string | null }>(
  user: T
): Promise<T> {
  let current = user
  for (let hops = 0; current.mergedIntoId && hops < 5; hops++) {
    const next = (await prisma.user.findUnique({
      where: { id: current.mergedIntoId }
    })) as T | null
    if (!next) break
    current = next
  }
  return current
}

/**
 * 按微信来源 openid 找回账号（来源：小程序 mp / 公众号 oa / 网站应用 web）；
 * 找不到时再按 unionid 找回并补齐来源 openid；仍找不到则新建微信游客。
 * 被合并的旧账号会跳到合并后的目标账号，避免同一微信再次建号。
 */
export async function findOrCreateWechatUser(input: WechatIdentityInput) {
  const openid = input.openid.trim()
  if (openid.length === 0) throw new Error('Invalid wechat code')
  const unionid =
    input.unionid != null && input.unionid.trim().length > 0 ? input.unionid.trim() : null
  const nickname =
    input.nickname != null && input.nickname.trim().length > 0 ? input.nickname.trim().slice(0, 64) : null
  const avatarUrl =
    input.avatarUrl != null && input.avatarUrl.trim().length > 0 ? input.avatarUrl.trim().slice(0, 500) : null

  let user = await findUserByWechatOpenId(input.source, openid)
  if (user) {
    user = await resolveMergedAccount(user)
  }
  if (!user && unionid) {
    const byUnion = await prisma.user.findUnique({ where: { wxUnionId: unionid } })
    if (byUnion) user = await resolveMergedAccount(byUnion)
  }

  if (user) {
    if (user.disabledAt) throw new Error('账号已被禁用，请联系管理员')
    const sourceField =
      input.source === 'oa' ? 'wxOaOpenId' : input.source === 'web' ? 'wxWebOpenId' : 'wxOpenId'
    const patch: {
      wxOpenId?: string
      wxOaOpenId?: string
      wxWebOpenId?: string
      wxUnionId?: string
      wxNickname?: string
      wxAvatarUrl?: string
      wxProfileUpdatedAt?: Date
    } = {}
    if (!user[sourceField]) patch[sourceField] = openid
    if (unionid && !user.wxUnionId) {
      const unionOwner = await prisma.user.findUnique({
        where: { wxUnionId: unionid },
        select: { id: true }
      })
      if (!unionOwner || unionOwner.id === user.id) patch.wxUnionId = unionid
    }
    if (nickname || avatarUrl) {
      if (nickname) patch.wxNickname = nickname
      if (avatarUrl) patch.wxAvatarUrl = avatarUrl
      patch.wxProfileUpdatedAt = new Date()
    }
    if (Object.keys(patch).length > 0) {
      user = await prisma.user.update({ where: { id: user.id }, data: patch })
    }
    const kids = await listChildren(user.id)
    if (kids.length === 0) {
      await createChild(user.id, '我')
      user = await prisma.user.findUniqueOrThrow({ where: { id: user.id } })
    }
    return user
  }

  let username = guestUsername(openid)
  const taken = await prisma.user.findUnique({ where: { username }, select: { id: true } })
  if (taken) username = `${username}_${randomBytes(2).toString('hex')}`
  try {
    const created = await prisma.user.create({
      data: {
        username,
        passwordHash: await hashPassword(randomBytes(24).toString('hex')),
        wxOpenId: input.source === 'mp' ? openid : null,
        wxOaOpenId: input.source === 'oa' ? openid : null,
        wxWebOpenId: input.source === 'web' ? openid : null,
        wxUnionId: unionid,
        wxNickname: nickname,
        wxAvatarUrl: avatarUrl,
        wxProfileUpdatedAt: nickname || avatarUrl ? new Date() : null,
        isGuest: true,
        hasOnboarded: true,
        activeRole: 'student',
        activeSubject: 'english',
        displayName: '微信用户'
      }
    })
    await createChild(created.id, '我')
    return prisma.user.findUniqueOrThrow({ where: { id: created.id } })
  } catch (error) {
    // 并发登录可能同时建号触发唯一约束冲突：回读已存在账号
    if ((error as { code?: string }).code === 'P2002') {
      const existing = await findUserByWechatOpenId(input.source, openid)
      if (existing) return resolveMergedAccount(existing)
    }
    throw error
  }
}

/** 用微信身份（openid/unionid）找回或创建游客并签发会话。 */
export async function loginWithWechatIdentity(
  identity: WechatIdentityInput,
  context?: SessionContext
) {
  const user = await findOrCreateWechatUser(identity)
  void recordUserLogin(user.id, identity.source)
  const tokens = await issueSessionTokens(user, context)
  return { ...tokens, user: await withFamily(user) }
}

/** 用小程序 code 换 OpenID。同一个 OpenID 始终回到同一个游客，不另开账号。 */
export async function wechatGuestLogin(code: string, context?: SessionContext) {
  const identity = await exchangeWechatCode(code)
  return loginWithWechatIdentity(
    { source: 'mp', openid: identity.openid, unionid: identity.unionid },
    context
  )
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
  await invalidateAccountRuntime(userId)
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
