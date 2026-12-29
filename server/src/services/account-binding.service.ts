import { invalidateAccountRuntime } from './account-runtime.service'
import { randomBytes } from 'crypto'
import type { Prisma } from '@prisma/client'
import prisma from '../prisma/client'
import { todayKey } from '../utils/date-key'
import { kvSet, kvTake } from './kv.service'
import { assertBindPhoneSms } from './sms.service'
import { exchangeWechatPhoneCode } from './wechat-mp.service'
import {
  exchangeWechatCode,
  getProfile,
  resolveMergedAccount,
  type WechatLoginSource
} from './auth.service'
import { mergeUsers, type MergeUsersResult } from './admin-user-risk.service'
import { issueSessionTokens, type SessionContext } from './auth-session.service'
import { invalidatePermissionCache } from '../entitlements/entitlement.service'
import { dropUserCache } from './auth-cache.service'

/**
 * 账号绑定中心：
 * - 绑定手机号（网页短信验证码 / 小程序微信手机号授权）
 * - 绑定微信（公众号网页 userinfo / 电脑扫码 / 小程序 wx.login）
 * - 手机号或微信已属于另一个账号时，生成一次性冲突凭证，由用户选择保留当前账号或原账号，
 *   另一个账号通过 mergeUsers 合并进保留账号后停用。
 */

const CONFLICT_TTL_MS = 10 * 60 * 1000
const CONFLICT_KEY_PREFIX = 'account:binding:conflict:'

export class BindingError extends Error {
  code: string
  status: number

  constructor(code: string, message: string, status = 400) {
    super(message)
    this.name = 'BindingError'
    this.code = code
    this.status = status
  }
}

export type BindingKind = 'phone' | 'wechat'

export interface WechatBindIdentity {
  source: WechatLoginSource
  openid: string
  unionid?: string | null
  nickname?: string | null
  avatarUrl?: string | null
}

export interface AccountBindings {
  phone: string | null
  phoneMasked: string | null
  isGuest: boolean
  wechat: {
    bound: boolean
    unionIdBound: boolean
    miniProgramBound: boolean
    officialAccountBound: boolean
    websiteAppBound: boolean
    nickname: string | null
    avatarUrl: string | null
    profileUpdatedAt: string | null
  }
}

export interface AccountBindingSummary {
  displayName: string
  isGuest: boolean
  phoneMasked: string | null
  wechatBound: boolean
  learners: number
  paidOrders: number
  hasMembership: boolean
  zhidou: number
  createdAt: string
}

export interface BindingConflict {
  field: BindingKind
  token: string
  current: AccountBindingSummary
  other: AccountBindingSummary
}

interface BindingConflictPayload {
  kind: BindingKind
  currentUserId: string
  otherUserId: string
  phone?: string
  identity?: WechatBindIdentity
}

export type BindPhoneResult =
  | { status: 'bound'; bound: true; user: Awaited<ReturnType<typeof getProfile>> }
  | { status: 'conflict'; code: string; message: string; conflict: BindingConflict }

export type BindWechatResult =
  | { status: 'bound'; bound: true; user: Awaited<ReturnType<typeof getProfile>> }
  | { status: 'conflict'; code: string; message: string; conflict: BindingConflict }

export interface BindingConflictResolution {
  kept: 'current' | 'other'
  user: Awaited<ReturnType<typeof getProfile>>
  merge: MergeUsersResult
  accessToken?: string
  refreshToken?: string
}

function conflictKey(token: string): string {
  return `${CONFLICT_KEY_PREFIX}${token}`
}

export function maskPhone(phone: string | null | undefined): string | null {
  const value = String(phone ?? '').trim()
  if (value.length < 7) return value.length > 0 ? value : null
  return `${value.slice(0, 3)}****${value.slice(-4)}`
}

function wechatSourceField(source: WechatLoginSource): 'wxOpenId' | 'wxOaOpenId' | 'wxWebOpenId' {
  if (source === 'oa') return 'wxOaOpenId'
  if (source === 'web') return 'wxWebOpenId'
  return 'wxOpenId'
}

function normalizeIdentity(input: WechatBindIdentity): WechatBindIdentity {
  const openid = String(input.openid ?? '').trim()
  if (openid.length === 0) throw new BindingError('WECHAT_IDENTITY_INVALID', '微信授权信息无效')
  const unionid = input.unionid != null && String(input.unionid).trim().length > 0
    ? String(input.unionid).trim()
    : null
  const nickname = input.nickname != null && String(input.nickname).trim().length > 0
    ? String(input.nickname).trim().slice(0, 64)
    : null
  const avatarUrl = input.avatarUrl != null && String(input.avatarUrl).trim().length > 0
    ? String(input.avatarUrl).trim().slice(0, 500)
    : null
  return {
    source: input.source,
    openid,
    unionid,
    ...(nickname ? { nickname } : {}),
    ...(avatarUrl ? { avatarUrl } : {})
  }
}

export async function getAccountBindings(userId: string): Promise<AccountBindings> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      phone: true,
      isGuest: true,
      wxOpenId: true,
      wxOaOpenId: true,
      wxWebOpenId: true,
      wxUnionId: true,
      wxNickname: true,
      wxAvatarUrl: true,
      wxProfileUpdatedAt: true
    }
  })
  if (!user) throw new BindingError('USER_NOT_FOUND', '用户不存在', 404)
  return {
    phone: user.phone,
    phoneMasked: maskPhone(user.phone),
    isGuest: user.isGuest,
    wechat: {
      bound: Boolean(user.wxOpenId || user.wxOaOpenId || user.wxWebOpenId || user.wxUnionId),
      unionIdBound: Boolean(user.wxUnionId),
      miniProgramBound: Boolean(user.wxOpenId),
      officialAccountBound: Boolean(user.wxOaOpenId),
      websiteAppBound: Boolean(user.wxWebOpenId),
      nickname: user.wxNickname,
      avatarUrl: user.wxAvatarUrl,
      profileUpdatedAt: user.wxProfileUpdatedAt ? user.wxProfileUpdatedAt.toISOString() : null
    }
  }
}

async function loadAccountSummary(userId: string): Promise<AccountBindingSummary> {
  const [user, learners, paidOrders, activeSubscriptions] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        username: true,
        displayName: true,
        wxNickname: true,
        phone: true,
        isGuest: true,
        wxOpenId: true,
        wxOaOpenId: true,
        wxWebOpenId: true,
        wxUnionId: true,
        zhidou: true,
        createdAt: true
      }
    }),
    prisma.learner.count({ where: { accountId: userId, archivedAt: null } }),
    prisma.paymentOrder.count({ where: { userId, status: 'paid' } }),
    prisma.subscription.count({
      where: { accountId: userId, status: 'active', endsAt: { gt: new Date() } }
    })
  ])
  if (!user) throw new BindingError('USER_NOT_FOUND', '用户不存在', 404)
  return {
    displayName: user.displayName || user.wxNickname || user.username,
    isGuest: user.isGuest,
    phoneMasked: maskPhone(user.phone),
    wechatBound: Boolean(user.wxOpenId || user.wxOaOpenId || user.wxWebOpenId || user.wxUnionId),
    learners,
    paidOrders,
    hasMembership: activeSubscriptions > 0,
    zhidou: user.zhidou,
    createdAt: user.createdAt.toISOString()
  }
}

async function createBindingConflict(args: {
  currentUserId: string
  otherUserId: string
  kind: BindingKind
  phone?: string
  identity?: WechatBindIdentity
}): Promise<BindingConflict> {
  const token = randomBytes(24).toString('hex')
  const payload: BindingConflictPayload = {
    kind: args.kind,
    currentUserId: args.currentUserId,
    otherUserId: args.otherUserId,
    ...(args.phone ? { phone: args.phone } : {}),
    ...(args.identity ? { identity: args.identity } : {})
  }
  await kvSet(conflictKey(token), payload, CONFLICT_TTL_MS)
  const [current, other] = await Promise.all([
    loadAccountSummary(args.currentUserId),
    loadAccountSummary(args.otherUserId)
  ])
  return { field: args.kind, token, current, other }
}

async function bindVerifiedPhone(userId: string, phone: string): Promise<BindPhoneResult> {
  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user) throw new BindingError('USER_NOT_FOUND', '用户不存在', 404)
  if (user.disabledAt) throw new BindingError('ACCOUNT_DISABLED', '账号已被禁用，请联系管理员', 400)

  if (user.phone === phone) {
    return { status: 'bound', bound: true, user: await getProfile(userId) }
  }
  if (user.phone) {
    throw new BindingError('PHONE_ALREADY_BOUND', '当前账号已绑定其他手机号', 409)
  }

  const ownerRaw = await prisma.user.findUnique({ where: { phone } })
  if (ownerRaw) {
    const owner = await resolveMergedAccount(ownerRaw)
    if (owner.id !== userId) {
      if (owner.disabledAt) {
        throw new BindingError('ACCOUNT_DISABLED', '该手机号绑定的账号已被禁用，请联系客服', 409)
      }
      const conflict = await createBindingConflict({
        currentUserId: userId,
        otherUserId: owner.id,
        kind: 'phone',
        phone
      })
      return {
        status: 'conflict',
        code: 'PHONE_TAKEN_BY_OTHER',
        message: '该手机号已绑定另一个账号',
        conflict
      }
    }
  }

  await prisma.user.update({
    where: { id: userId },
    data: { phone, isGuest: false, zhidouGrantedOn: todayKey() }
  })
  await Promise.all([dropUserCache(userId), invalidatePermissionCache(userId), invalidateAccountRuntime(userId)])
  return { status: 'bound', bound: true, user: await getProfile(userId) }
}

/** 网页/手机号短信验证码绑定手机号。 */
export async function bindPhoneWithSms(
  userId: string,
  phoneInput: string,
  code: string
): Promise<BindPhoneResult> {
  const phone = await assertBindPhoneSms(phoneInput, code)
  return bindVerifiedPhone(userId, phone)
}

/** 小程序 getPhoneNumber 授权 code 绑定手机号。 */
export async function bindPhoneWithWechatCode(
  userId: string,
  code: string
): Promise<BindPhoneResult> {
  const phone = await exchangeWechatPhoneCode(code)
  return bindVerifiedPhone(userId, phone)
}

/** 把微信身份（openid/unionid/昵称头像）绑定到指定账号；冲突时返回一次性选择凭证。 */
export async function bindWechatIdentity(
  userId: string,
  rawIdentity: WechatBindIdentity
): Promise<BindWechatResult> {
  const identity = normalizeIdentity(rawIdentity)
  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user) throw new BindingError('USER_NOT_FOUND', '用户不存在', 404)
  if (user.disabledAt) throw new BindingError('ACCOUNT_DISABLED', '账号已被禁用，请联系管理员', 400)

  const sourceField = wechatSourceField(identity.source)
  if (user[sourceField] && user[sourceField] !== identity.openid) {
    throw new BindingError('WECHAT_ALREADY_BOUND', '当前账号已绑定其他微信', 409)
  }
  if (user.wxUnionId && identity.unionid && user.wxUnionId !== identity.unionid) {
    throw new BindingError('WECHAT_ALREADY_BOUND', '当前账号已绑定其他微信', 409)
  }

  const openidWhere =
    identity.source === 'oa'
      ? { wxOaOpenId: identity.openid }
      : identity.source === 'web'
        ? { wxWebOpenId: identity.openid }
        : { wxOpenId: identity.openid }
  const openidOwnerRaw = await prisma.user.findUnique({ where: openidWhere })
  const openidOwner = openidOwnerRaw ? await resolveMergedAccount(openidOwnerRaw) : null
  const unionOwnerRaw = identity.unionid
    ? await prisma.user.findUnique({ where: { wxUnionId: identity.unionid } })
    : null
  const unionOwner = unionOwnerRaw ? await resolveMergedAccount(unionOwnerRaw) : null

  const otherIds = new Set<string>()
  if (openidOwner && openidOwner.id !== userId) otherIds.add(openidOwner.id)
  if (unionOwner && unionOwner.id !== userId) otherIds.add(unionOwner.id)
  if (otherIds.size > 1) {
    throw new BindingError(
      'WECHAT_IDENTITY_CONFLICT',
      '该微信同时关联了多个账号，请联系客服处理',
      409
    )
  }
  if (otherIds.size === 1) {
    const otherId = [...otherIds][0]
    const conflict = await createBindingConflict({
      currentUserId: userId,
      otherUserId: otherId,
      kind: 'wechat',
      identity
    })
    return {
      status: 'conflict',
      code: openidOwner && openidOwner.id === otherId ? 'WECHAT_OPENID_TAKEN' : 'WECHAT_UNIONID_TAKEN',
      message: '该微信已绑定另一个账号',
      conflict
    }
  }

  const patch: Prisma.UserUpdateInput = {}
  if (!user[sourceField]) patch[sourceField] = identity.openid
  if (identity.unionid && !user.wxUnionId) patch.wxUnionId = identity.unionid
  if (identity.nickname) patch.wxNickname = identity.nickname
  if (identity.avatarUrl) patch.wxAvatarUrl = identity.avatarUrl
  if (identity.nickname || identity.avatarUrl) patch.wxProfileUpdatedAt = new Date()
  if (Object.keys(patch).length > 0) {
    try {
      await prisma.user.update({ where: { id: userId }, data: patch })
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new BindingError('WECHAT_OPENID_TAKEN', '该微信已绑定其他账号', 409)
      }
      throw error
    }
  }
  await dropUserCache(userId)
  return { status: 'bound', bound: true, user: await getProfile(userId) }
}

/** 小程序 wx.login code 绑定微信（绑定当前登录账号与当前微信）。 */
export async function bindWechatWithMiniProgramCode(
  userId: string,
  code: string
): Promise<BindWechatResult> {
  const identity = await exchangeWechatCode(code)
  return bindWechatIdentity(userId, {
    source: 'mp',
    openid: identity.openid,
    unionid: identity.unionid
  })
}

async function applyWechatAfterMerge(targetId: string, identity: WechatBindIdentity): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: targetId } })
  if (!user) throw new BindingError('USER_NOT_FOUND', '用户不存在', 404)
  const sourceField = wechatSourceField(identity.source)
  if (user[sourceField] && user[sourceField] !== identity.openid) {
    throw new BindingError('WECHAT_ALREADY_BOUND', '保留的账号已绑定其他微信', 409)
  }
  const patch: Prisma.UserUpdateInput = {}
  if (!user[sourceField]) patch[sourceField] = identity.openid
  if (identity.unionid && !user.wxUnionId) patch.wxUnionId = identity.unionid
  if (identity.unionid && user.wxUnionId && user.wxUnionId !== identity.unionid) {
    throw new BindingError('WECHAT_ALREADY_BOUND', '保留的账号已绑定其他微信', 409)
  }
  if (identity.nickname) patch.wxNickname = identity.nickname
  if (identity.avatarUrl) patch.wxAvatarUrl = identity.avatarUrl
  if (identity.nickname || identity.avatarUrl) patch.wxProfileUpdatedAt = new Date()
  if (Object.keys(patch).length > 0) {
    try {
      await prisma.user.update({ where: { id: targetId }, data: patch })
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new BindingError('WECHAT_OPENID_TAKEN', '该微信已绑定其他账号', 409)
      }
      throw error
    }
  }
}

async function applyPhoneAfterMerge(targetId: string, phone: string): Promise<void> {
  const refreshed = await prisma.user.findUnique({
    where: { id: targetId },
    select: { phone: true, isGuest: true }
  })
  if (!refreshed) throw new BindingError('USER_NOT_FOUND', '用户不存在', 404)
  if (refreshed.phone && refreshed.phone !== phone) {
    throw new BindingError('PHONE_ALREADY_BOUND', '保留的账号已绑定其他手机号', 409)
  }
  if (refreshed.phone === phone && !refreshed.isGuest) return
  const owner = await prisma.user.findUnique({ where: { phone }, select: { id: true } })
  if (owner && owner.id !== targetId) {
    await prisma.user.update({ where: { id: owner.id }, data: { phone: null } })
  }
  await prisma.user.update({
    where: { id: targetId },
    data: { phone, isGuest: false }
  })
  await invalidateAccountRuntime(targetId)
}

/** 用户确认冲突选择：保留当前账号（把原账号合并进来）或保留原账号（切换登录到原账号）。 */
export async function resolveBindingConflict(
  userId: string,
  tokenInput: string,
  action: 'keep_current' | 'keep_other',
  context?: SessionContext
): Promise<BindingConflictResolution> {
  const token = String(tokenInput ?? '').trim()
  if (token.length === 0) {
    throw new BindingError('CONFLICT_EXPIRED', '操作已过期，请重新验证', 400)
  }
  const payload = await kvTake<BindingConflictPayload>(conflictKey(token))
  if (!payload || payload.currentUserId !== userId) {
    throw new BindingError('CONFLICT_EXPIRED', '操作已过期，请重新验证', 400)
  }

  const [currentUser, otherUser] = await Promise.all([
    prisma.user.findUnique({ where: { id: payload.currentUserId } }),
    prisma.user.findUnique({ where: { id: payload.otherUserId } })
  ])
  if (!currentUser || !otherUser) {
    throw new BindingError('USER_NOT_FOUND', '账号不存在，请刷新后重试', 404)
  }

  const keepCurrent = action === 'keep_current'
  const targetId = keepCurrent ? payload.currentUserId : payload.otherUserId
  const sourceId = keepCurrent ? payload.otherUserId : payload.currentUserId
  const targetUser = keepCurrent ? currentUser : otherUser
  const sourceUser = keepCurrent ? otherUser : currentUser

  if (targetUser.disabledAt || targetUser.mergedIntoId) {
    throw new BindingError('TARGET_USER_UNAVAILABLE', '保留的账号已被禁用或已合并，无法合并', 409)
  }
  if (sourceUser.mergedIntoId) {
    throw new BindingError('SOURCE_ALREADY_MERGED', '该账号已经合并过，无需重复合并', 409)
  }
  if (
    payload.kind === 'phone' &&
    targetUser.phone &&
    targetUser.phone !== payload.phone
  ) {
    throw new BindingError('PHONE_ALREADY_BOUND', '保留的账号已绑定其他手机号', 409)
  }
  if (payload.kind === 'wechat' && payload.identity) {
    const sourceField = wechatSourceField(payload.identity.source)
    if (targetUser[sourceField] && targetUser[sourceField] !== payload.identity.openid) {
      throw new BindingError('WECHAT_ALREADY_BOUND', '保留的账号已绑定其他微信', 409)
    }
    if (
      targetUser.wxUnionId &&
      payload.identity.unionid &&
      targetUser.wxUnionId !== payload.identity.unionid
    ) {
      throw new BindingError('WECHAT_ALREADY_BOUND', '保留的账号已绑定其他微信', 409)
    }
  }

  let merge: MergeUsersResult
  try {
    merge = await mergeUsers(userId, sourceId, targetId)
  } catch (error) {
    const message = (error as Error).message
    if (message === 'MERGE_SAME_USER') {
      throw new BindingError('MERGE_SAME_USER', '不能合并同一个账号', 400)
    }
    if (message === 'SOURCE_ALREADY_MERGED') {
      throw new BindingError('SOURCE_ALREADY_MERGED', '该账号已经合并过，无需重复合并', 409)
    }
    if (message === 'TARGET_USER_UNAVAILABLE') {
      throw new BindingError('TARGET_USER_UNAVAILABLE', '保留的账号已被禁用或已合并，无法合并', 409)
    }
    if (message === 'USER_NOT_FOUND') {
      throw new BindingError('USER_NOT_FOUND', '账号不存在，请刷新后重试', 404)
    }
    throw error
  }

  if (payload.kind === 'phone' && payload.phone) {
    await applyPhoneAfterMerge(targetId, payload.phone)
  }
  if (payload.kind === 'wechat' && payload.identity) {
    await applyWechatAfterMerge(targetId, payload.identity)
  }

  await Promise.all([invalidatePermissionCache(targetId), dropUserCache(targetId), invalidateAccountRuntime(targetId)])
  const profile = await getProfile(targetId)

  if (keepCurrent) {
    return { kept: 'current', user: profile, merge }
  }

  const targetRow = await prisma.user.findUnique({ where: { id: targetId } })
  if (!targetRow) throw new BindingError('USER_NOT_FOUND', '账号不存在，请刷新后重试', 404)
  const tokens = await issueSessionTokens(targetRow, context)
  await prisma.user.update({
    where: { id: targetId },
    data: { lastLoginAt: new Date(), lastLoginSource: 'account_merge' }
  })
  return {
    kept: 'other',
    user: profile,
    merge,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken
  }
}
