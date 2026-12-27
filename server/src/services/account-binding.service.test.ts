import { beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn(), update: vi.fn() },
  learner: { count: vi.fn() },
  paymentOrder: { count: vi.fn() },
  subscription: { count: vi.fn() }
}))
const kvMock = vi.hoisted(() => ({ kvSet: vi.fn(), kvTake: vi.fn() }))
const authMock = vi.hoisted(() => ({
  exchangeWechatCode: vi.fn(),
  getProfile: vi.fn(),
  resolveMergedAccount: vi.fn()
}))
const mergeMock = vi.hoisted(() => ({ mergeUsers: vi.fn() }))
const smsMock = vi.hoisted(() => ({ assertBindPhoneSms: vi.fn() }))
const wechatPhoneMock = vi.hoisted(() => ({ exchangeWechatPhoneCode: vi.fn() }))
const sessionMock = vi.hoisted(() => ({ issueSessionTokens: vi.fn() }))
const entitlementMock = vi.hoisted(() => ({ invalidatePermissionCache: vi.fn() }))
const cacheMock = vi.hoisted(() => ({ dropUserCache: vi.fn() }))

vi.mock('../prisma/client', () => ({ default: prismaMock }))
vi.mock('./kv.service', () => kvMock)
vi.mock('./auth.service', () => authMock)
vi.mock('./admin-user-risk.service', () => mergeMock)
vi.mock('./sms.service', () => smsMock)
vi.mock('./wechat-mp.service', () => wechatPhoneMock)
vi.mock('./auth-session.service', () => sessionMock)
vi.mock('../entitlements/entitlement.service', () => entitlementMock)
vi.mock('./auth-cache.service', () => cacheMock)

import {
  BindingError,
  bindPhoneWithSms,
  bindPhoneWithWechatCode,
  bindWechatIdentity,
  bindWechatWithMiniProgramCode,
  getAccountBindings,
  maskPhone,
  resolveBindingConflict
} from './account-binding.service'

function userRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'u1',
    username: 'guest_u1',
    displayName: '游客',
    isGuest: true,
    phone: null,
    disabledAt: null,
    mergedIntoId: null,
    wxOpenId: null,
    wxOaOpenId: null,
    wxWebOpenId: null,
    wxUnionId: null,
    wxNickname: null,
    wxAvatarUrl: null,
    wxProfileUpdatedAt: null,
    zhidou: 0,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    tokenVersion: 0,
    ...overrides
  }
}

const profile = { id: 'u1', username: 'guest_u1', isGuest: false, children: [], learner: null }

function setupConflictSummaries(current: ReturnType<typeof userRow>, other: ReturnType<typeof userRow>) {
  prismaMock.learner.count.mockImplementation(async ({ where }: { where: { accountId: string } }) =>
    where.accountId === 'u1' ? 2 : 1
  )
  prismaMock.paymentOrder.count.mockImplementation(async ({ where }: { where: { userId: string } }) =>
    where.userId === 'u1' ? 0 : 1
  )
  prismaMock.subscription.count.mockImplementation(
    async ({ where }: { where: { accountId: string } }) => (where.accountId === 'u2' ? 1 : 0)
  )
  prismaMock.user.findUnique.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
    if (where.id === current.id) return current
    if (where.id === other.id) return other
    if (where.phone && where.phone === other.phone) return other
    if (where.wxOaOpenId && where.wxOaOpenId === other.wxOaOpenId) return other
    if (where.wxUnionId && where.wxUnionId === other.wxUnionId) return other
    return null
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  authMock.resolveMergedAccount.mockImplementation(async (user: unknown) => user)
  authMock.getProfile.mockResolvedValue(profile)
  prismaMock.user.update.mockResolvedValue({})
  kvMock.kvSet.mockResolvedValue(undefined)
  prismaMock.learner.count.mockResolvedValue(0)
  prismaMock.paymentOrder.count.mockResolvedValue(0)
  prismaMock.subscription.count.mockResolvedValue(0)
})

describe('maskPhone / getAccountBindings', () => {
  it('masks mainland phone', () => {
    expect(maskPhone('13800138000')).toBe('138****8000')
    expect(maskPhone(null)).toBeNull()
    expect(maskPhone('123')).toBe('123')
  })

  it('returns phone and wechat binding status', async () => {
    prismaMock.user.findUnique.mockResolvedValue(
      userRow({
        phone: '13800138000',
        isGuest: false,
        wxOpenId: 'mp-1',
        wxUnionId: 'union-1',
        wxNickname: '微信小明',
        wxProfileUpdatedAt: new Date('2026-12-02T00:00:00Z')
      })
    )
    const result = await getAccountBindings('u1')
    expect(result).toMatchObject({
      phone: '13800138000',
      phoneMasked: '138****8000',
      isGuest: false,
      wechat: {
        bound: true,
        unionIdBound: true,
        miniProgramBound: true,
        officialAccountBound: false,
        websiteAppBound: false,
        nickname: '微信小明',
        profileUpdatedAt: '2026-12-02T00:00:00.000Z'
      }
    })
  })
})

describe('bind phone', () => {
  it('binds a free phone via SMS and marks account as non-guest', async () => {
    smsMock.assertBindPhoneSms.mockResolvedValue('13800138000')
    prismaMock.user.findUnique
      .mockResolvedValueOnce(userRow())
      .mockResolvedValueOnce(null)

    const result = await bindPhoneWithSms('u1', '13800138000', '123456')

    expect(result).toMatchObject({ status: 'bound', bound: true, user: profile })
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: expect.objectContaining({ phone: '13800138000', isGuest: false })
    })
  })

  it('is idempotent when the phone is already bound to the current account', async () => {
    smsMock.assertBindPhoneSms.mockResolvedValue('13800138000')
    prismaMock.user.findUnique.mockResolvedValueOnce(userRow({ phone: '13800138000', isGuest: false }))

    const result = await bindPhoneWithSms('u1', '13800138000', '123456')
    expect(result.status).toBe('bound')
    expect(prismaMock.user.update).not.toHaveBeenCalled()
  })

  it('rejects when the current account already has a different phone', async () => {
    smsMock.assertBindPhoneSms.mockResolvedValue('13900139000')
    prismaMock.user.findUnique.mockResolvedValueOnce(userRow({ phone: '13800138000', isGuest: false }))

    await expect(bindPhoneWithSms('u1', '13900139000', '123456')).rejects.toMatchObject({
      code: 'PHONE_ALREADY_BOUND',
      status: 409
    })
  })

  it('returns a conflict token + account summaries when the phone belongs to another account', async () => {
    smsMock.assertBindPhoneSms.mockResolvedValue('13800138000')
    const current = userRow({ id: 'u1' })
    const other = userRow({
      id: 'u2',
      displayName: '手机账号',
      phone: '13800138000',
      isGuest: false,
      wxOpenId: 'mp-2'
    })
    setupConflictSummaries(current, other)

    const result = await bindPhoneWithSms('u1', '13800138000', '123456')

    expect(result.status).toBe('conflict')
    if (result.status !== 'conflict') return
    expect(result.code).toBe('PHONE_TAKEN_BY_OTHER')
    expect(result.conflict.field).toBe('phone')
    expect(result.conflict.token).toMatch(/^[a-f0-9]+$/)
    expect(result.conflict.current).toMatchObject({ displayName: '游客', learners: 2, paidOrders: 0 })
    expect(result.conflict.other).toMatchObject({
      displayName: '手机账号',
      phoneMasked: '138****8000',
      wechatBound: true,
      learners: 1,
      paidOrders: 1,
      hasMembership: true
    })
    expect(prismaMock.user.update).not.toHaveBeenCalled()
    expect(kvMock.kvSet).toHaveBeenCalledWith(
      expect.stringContaining('account:binding:conflict:'),
      expect.objectContaining({ kind: 'phone', phone: '13800138000' }),
      expect.any(Number)
    )
  })

  it('rejects when the owner account is disabled', async () => {
    smsMock.assertBindPhoneSms.mockResolvedValue('13800138000')
    prismaMock.user.findUnique
      .mockResolvedValueOnce(userRow())
      .mockResolvedValueOnce(userRow({ id: 'u2', phone: '13800138000', disabledAt: new Date() }))

    await expect(bindPhoneWithSms('u1', '13800138000', '123456')).rejects.toMatchObject({
      code: 'ACCOUNT_DISABLED'
    })
  })

  it('binds phone from mini-program getPhoneNumber code without SMS', async () => {
    wechatPhoneMock.exchangeWechatPhoneCode.mockResolvedValue('13600136000')
    prismaMock.user.findUnique
      .mockResolvedValueOnce(userRow())
      .mockResolvedValueOnce(null)

    const result = await bindPhoneWithWechatCode('u1', 'phone-code')
    expect(result.status).toBe('bound')
    expect(wechatPhoneMock.exchangeWechatPhoneCode).toHaveBeenCalledWith('phone-code')
    expect(smsMock.assertBindPhoneSms).not.toHaveBeenCalled()
  })
})

describe('bind WeChat identity', () => {
  it('binds openid + unionid + profile when free', async () => {
    const current = userRow()
    prismaMock.user.findUnique.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
      if (where.id === 'u1') return current
      return null
    })

    const result = await bindWechatIdentity('u1', {
      source: 'web',
      openid: 'web-openid',
      unionid: 'union-1',
      nickname: '微信小明',
      avatarUrl: 'https://img.example/a.png'
    })

    expect(result.status).toBe('bound')
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: {
        wxWebOpenId: 'web-openid',
        wxUnionId: 'union-1',
        wxNickname: '微信小明',
        wxAvatarUrl: 'https://img.example/a.png',
        wxProfileUpdatedAt: expect.any(Date)
      }
    })
  })

  it('rejects binding a different WeChat to an account already bound with another openid', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce(userRow({ wxOaOpenId: 'other-openid' }))
    await expect(
      bindWechatIdentity('u1', { source: 'oa', openid: 'oa-openid', unionid: null })
    ).rejects.toMatchObject({ code: 'WECHAT_ALREADY_BOUND', status: 409 })
  })

  it('returns a conflict when unionid belongs to another account', async () => {
    const current = userRow({ id: 'u1' })
    const other = userRow({ id: 'u2', wxOpenId: 'mp-2', wxUnionId: 'union-1', isGuest: false })
    setupConflictSummaries(current, other)
    prismaMock.user.findUnique.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
      if (where.id === 'u1') return current
      if (where.id === 'u2') return other
      if (where.wxOaOpenId === 'oa-openid') return null
      if (where.wxUnionId === 'union-1') return other
      return null
    })

    const result = await bindWechatIdentity('u1', {
      source: 'oa',
      openid: 'oa-openid',
      unionid: 'union-1',
      nickname: '微信小明'
    })

    expect(result.status).toBe('conflict')
    if (result.status !== 'conflict') return
    expect(result.code).toBe('WECHAT_UNIONID_TAKEN')
    expect(result.conflict.field).toBe('wechat')
    expect(result.conflict.other.wechatBound).toBe(true)
    expect(kvMock.kvSet).toHaveBeenCalledWith(
      expect.stringContaining('account:binding:conflict:'),
      expect.objectContaining({
        kind: 'wechat',
        identity: expect.objectContaining({ source: 'oa', openid: 'oa-openid', unionid: 'union-1' })
      }),
      expect.any(Number)
    )
  })

  it('exchanges mini-program login code and binds mp identity', async () => {
    authMock.exchangeWechatCode.mockResolvedValue({ openid: 'mp-openid', unionid: 'union-mp' })
    prismaMock.user.findUnique.mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
      where.id === 'u1' ? userRow() : null
    )

    const result = await bindWechatWithMiniProgramCode('u1', 'wx-login-code')
    expect(result.status).toBe('bound')
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { wxOpenId: 'mp-openid', wxUnionId: 'union-mp' }
    })
  })
})

describe('resolveBindingConflict', () => {
  it('rejects expired/unknown conflict tokens', async () => {
    kvMock.kvTake.mockResolvedValue(null)
    await expect(
      resolveBindingConflict('u1', 'token-12345678', 'keep_current')
    ).rejects.toMatchObject({ code: 'CONFLICT_EXPIRED', status: 400 })
  })

  it('rejects tokens created for another current user', async () => {
    kvMock.kvTake.mockResolvedValue({
      kind: 'phone',
      currentUserId: 'other-user',
      otherUserId: 'u2',
      phone: '13800138000'
    })
    await expect(
      resolveBindingConflict('u1', 'token-12345678', 'keep_current')
    ).rejects.toMatchObject({ code: 'CONFLICT_EXPIRED' })
    expect(mergeMock.mergeUsers).not.toHaveBeenCalled()
  })

  it('keep_current merges the other account into current and keeps the phone', async () => {
    const current = userRow({ id: 'u1' })
    const other = userRow({ id: 'u2', phone: '13800138000', isGuest: false })
    kvMock.kvTake.mockResolvedValue({
      kind: 'phone',
      currentUserId: 'u1',
      otherUserId: 'u2',
      phone: '13800138000'
    })
    prismaMock.user.findUnique.mockImplementation(
      async ({ where, select }: { where: Record<string, unknown>; select?: Record<string, unknown> }) => {
        if (where.id === 'u1') {
          if (select) return { phone: '13800138000', isGuest: false }
          return current
        }
        if (where.id === 'u2') return other
        if (where.phone === '13800138000') return { id: 'u1' }
        return null
      }
    )
    mergeMock.mergeUsers.mockResolvedValue({
      sourceUserId: 'u2',
      targetUserId: 'u1',
      moved: { learners: 1 },
      skipped: {}
    })

    const result = await resolveBindingConflict('u1', 'token-12345678', 'keep_current')

    expect(mergeMock.mergeUsers).toHaveBeenCalledWith('u1', 'u2', 'u1')
    expect(result).toMatchObject({ kept: 'current', user: profile })
    expect(result.accessToken).toBeUndefined()
    expect(entitlementMock.invalidatePermissionCache).toHaveBeenCalledWith('u1')
  })

  it('keep_other merges current into other and issues a fresh session for the retained account', async () => {
    const current = userRow({ id: 'u1' })
    const other = userRow({ id: 'u2', phone: '13800138000', isGuest: false, username: 'phone_user' })
    kvMock.kvTake.mockResolvedValue({
      kind: 'phone',
      currentUserId: 'u1',
      otherUserId: 'u2',
      phone: '13800138000'
    })
    prismaMock.user.findUnique.mockImplementation(
      async ({ where, select }: { where: Record<string, unknown>; select?: Record<string, unknown> }) => {
        if (where.id === 'u1') return current
        if (where.id === 'u2') {
          if (select) return { phone: '13800138000', isGuest: false }
          return other
        }
        return null
      }
    )
    mergeMock.mergeUsers.mockResolvedValue({
      sourceUserId: 'u1',
      targetUserId: 'u2',
      moved: {},
      skipped: {}
    })
    authMock.getProfile.mockResolvedValue({ id: 'u2', username: 'phone_user', isGuest: false })
    sessionMock.issueSessionTokens.mockResolvedValue({
      accessToken: 'new-access',
      refreshToken: 'new-refresh'
    })

    const result = await resolveBindingConflict('u1', 'token-12345678', 'keep_other', {
      userAgent: 'ua',
      ip: '1.2.3.4'
    })

    expect(mergeMock.mergeUsers).toHaveBeenCalledWith('u1', 'u1', 'u2')
    expect(sessionMock.issueSessionTokens).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'u2' }),
      { userAgent: 'ua', ip: '1.2.3.4' }
    )
    expect(result).toMatchObject({
      kept: 'other',
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      user: { id: 'u2' }
    })
  })

  it('keep_current for wechat conflict attaches missing identity after merge', async () => {
    const current = userRow({ id: 'u1' })
    const other = userRow({ id: 'u2', wxOaOpenId: 'oa-openid', wxUnionId: 'union-1' })
    kvMock.kvTake.mockResolvedValue({
      kind: 'wechat',
      currentUserId: 'u1',
      otherUserId: 'u2',
      identity: {
        source: 'oa',
        openid: 'oa-openid',
        unionid: 'union-1',
        nickname: '微信小明'
      }
    })
    prismaMock.user.findUnique.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
      if (where.id === 'u1') return current
      if (where.id === 'u2') return other
      return null
    })
    mergeMock.mergeUsers.mockResolvedValue({
      sourceUserId: 'u2',
      targetUserId: 'u1',
      moved: {},
      skipped: {}
    })

    const result = await resolveBindingConflict('u1', 'token-12345678', 'keep_current')

    expect(mergeMock.mergeUsers).toHaveBeenCalledWith('u1', 'u2', 'u1')
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: {
        wxOaOpenId: 'oa-openid',
        wxUnionId: 'union-1',
        wxNickname: '微信小明',
        wxProfileUpdatedAt: expect.any(Date)
      }
    })
    expect(result.kept).toBe('current')
  })

  it('rejects before merging when the retained account now has a different phone or WeChat', async () => {
    const current = userRow({ id: 'u1' })
    const other = userRow({ id: 'u2', phone: '13900139000', isGuest: false })
    kvMock.kvTake.mockResolvedValue({
      kind: 'phone',
      currentUserId: 'u1',
      otherUserId: 'u2',
      phone: '13800138000'
    })
    prismaMock.user.findUnique.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
      if (where.id === 'u1') return current
      if (where.id === 'u2') return other
      return null
    })
    await expect(
      resolveBindingConflict('u1', 'token-12345678', 'keep_other')
    ).rejects.toMatchObject({ code: 'PHONE_ALREADY_BOUND', status: 409 })
    expect(mergeMock.mergeUsers).not.toHaveBeenCalled()

    kvMock.kvTake.mockResolvedValue({
      kind: 'wechat',
      currentUserId: 'u1',
      otherUserId: 'u2',
      identity: { source: 'oa', openid: 'oa-openid', unionid: 'union-1' }
    })
    const wechatOther = userRow({ id: 'u2', wxOaOpenId: 'different-openid' })
    prismaMock.user.findUnique.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
      if (where.id === 'u1') return current
      if (where.id === 'u2') return wechatOther
      return null
    })
    await expect(
      resolveBindingConflict('u1', 'token-12345678', 'keep_other')
    ).rejects.toMatchObject({ code: 'WECHAT_ALREADY_BOUND', status: 409 })
    expect(mergeMock.mergeUsers).not.toHaveBeenCalled()
  })

  it('maps merge failures into BindingError codes', async () => {
    const current = userRow({ id: 'u1' })
    const other = userRow({ id: 'u2', phone: '13800138000', isGuest: false })
    kvMock.kvTake.mockResolvedValue({
      kind: 'phone',
      currentUserId: 'u1',
      otherUserId: 'u2',
      phone: '13800138000'
    })
    prismaMock.user.findUnique.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
      if (where.id === 'u1') return current
      if (where.id === 'u2') return other
      return null
    })
    mergeMock.mergeUsers.mockRejectedValue(new Error('TARGET_USER_UNAVAILABLE'))

    await expect(
      resolveBindingConflict('u1', 'token-12345678', 'keep_current')
    ).rejects.toMatchObject({ code: 'TARGET_USER_UNAVAILABLE', status: 409 })
    expect(new BindingError('X', 'y').code).toBe('X')
  })
})
