import { beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => ({
  user: {
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    findUniqueOrThrow: vi.fn()
  }
}))

const familyMock = vi.hoisted(() => ({
  createChild: vi.fn(),
  ensureActiveLearner: vi.fn(),
  listChildren: vi.fn()
}))

const sessionMock = vi.hoisted(() => ({
  issueSessionTokens: vi.fn(),
  rotateSessionTokens: vi.fn()
}))

const passwordMock = vi.hoisted(() => ({
  hashPassword: vi.fn(),
  comparePassword: vi.fn()
}))

const smsMock = vi.hoisted(() => ({
  assertRegisterSms: vi.fn(),
  assertPhoneLoginSms: vi.fn()
}))

vi.mock('../prisma/client', () => ({ default: prismaMock }))
vi.mock('./family.service', () => familyMock)
vi.mock('./auth-session.service', () => sessionMock)
vi.mock('../utils/password', () => passwordMock)
vi.mock('./sms.service', () => smsMock)

import {
  findOrCreateWechatUser,
  loginWithPhone,
  loginWithWechatIdentity,
  wechatGuestLogin
} from './auth.service'

function user(overrides: Record<string, unknown> = {}) {
  return {
    id: 'u1',
    username: 'guest_abc',
    passwordHash: 'hashed',
    isAdmin: false,
    plan: 'free',
    phone: null,
    disabledAt: null,
    mergedIntoId: null,
    twoFactorEnabled: false,
    wxOpenId: null,
    wxOaOpenId: null,
    wxWebOpenId: null,
    wxUnionId: null,
    isGuest: true,
    hasOnboarded: true,
    activeSubject: 'english',
    displayName: '游客',
    activeLearnerId: null,
    activeRole: 'student',
    tokenVersion: 0,
    ...overrides
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  vi.stubEnv('NODE_ENV', 'test')
  passwordMock.hashPassword.mockResolvedValue('hashed')
  familyMock.createChild.mockResolvedValue({ id: 'child-1' })
  familyMock.listChildren.mockResolvedValue([{ id: 'child-1', name: '我' }])
  familyMock.ensureActiveLearner.mockResolvedValue({
    activeLearnerId: 'child-1',
    learner: { id: 'child-1', name: '我' },
    children: [{ id: 'child-1', name: '我' }]
  })
  sessionMock.issueSessionTokens.mockResolvedValue({
    accessToken: 'access',
    refreshToken: 'refresh'
  })
})

describe('wechat identity resolver', () => {
  it('reuses an existing account found by provider openid', async () => {
    const existing = user({ wxOaOpenId: 'oa-openid' })
    prismaMock.user.findUnique.mockResolvedValueOnce(existing)

    const result = await findOrCreateWechatUser({ source: 'oa', openid: 'oa-openid' })

    expect(result).toBe(existing)
    expect(prismaMock.user.create).not.toHaveBeenCalled()
    expect(familyMock.createChild).not.toHaveBeenCalled()
  })

  it('creates a child when an existing account has none', async () => {
    const existing = user({ wxWebOpenId: 'web-openid' })
    prismaMock.user.findUnique.mockResolvedValueOnce(existing)
    familyMock.listChildren.mockResolvedValueOnce([])
    const refreshed = user({ id: 'u1', activeLearnerId: 'child-1' })
    prismaMock.user.findUniqueOrThrow.mockResolvedValueOnce(refreshed)

    const result = await findOrCreateWechatUser({ source: 'web', openid: 'web-openid' })

    expect(familyMock.createChild).toHaveBeenCalledWith('u1', '我')
    expect(result).toBe(refreshed)
  })

  it('links a provider openid to the account found by unionid', async () => {
    const existing = user({ wxOpenId: 'mp-openid', wxUnionId: 'union-1' })
    prismaMock.user.findUnique
      .mockResolvedValueOnce(null) // by source openid
      .mockResolvedValueOnce(existing) // by unionid
    const updated = user({ wxOpenId: 'mp-openid', wxWebOpenId: 'web-openid', wxUnionId: 'union-1' })
    prismaMock.user.update.mockResolvedValueOnce(updated)

    const result = await findOrCreateWechatUser({
      source: 'web',
      openid: 'web-openid',
      unionid: 'union-1'
    })

    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { wxWebOpenId: 'web-openid' }
    })
    expect(result).toBe(updated)
  })

  it('does not attach a unionid owned by another account', async () => {
    const existing = user({ wxOpenId: 'mp-openid', wxUnionId: null })
    prismaMock.user.findUnique
      .mockResolvedValueOnce(existing) // by source openid
      .mockResolvedValueOnce({ id: 'other-owner' }) // unionid owner check
    familyMock.listChildren.mockResolvedValueOnce([{ id: 'child-1', name: '我' }])

    const result = await findOrCreateWechatUser({
      source: 'mp',
      openid: 'mp-openid',
      unionid: 'union-1'
    })

    expect(prismaMock.user.update).not.toHaveBeenCalled()
    expect(result).toBe(existing)
  })

  it('creates a WeChat guest on first login', async () => {
    prismaMock.user.findUnique
      .mockResolvedValueOnce(null) // by source openid
      .mockResolvedValueOnce(null) // username availability
    const created = user({ id: 'new-user', wxOaOpenId: 'oa-new' })
    prismaMock.user.create.mockResolvedValueOnce(created)
    prismaMock.user.findUniqueOrThrow.mockResolvedValueOnce(created)

    const result = await findOrCreateWechatUser({ source: 'oa', openid: 'oa-new' })

    expect(prismaMock.user.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        wxOpenId: null,
        wxOaOpenId: 'oa-new',
        wxWebOpenId: null,
        wxUnionId: null,
        isGuest: true,
        hasOnboarded: true,
        activeRole: 'student',
        activeSubject: 'english',
        displayName: '微信用户'
      })
    })
    expect(familyMock.createChild).toHaveBeenCalledWith('new-user', '我')
    expect(result).toBe(created)
  })

  it('stores WeChat nickname and avatar when OAuth returns profile info', async () => {
    prismaMock.user.findUnique
      .mockResolvedValueOnce(null) // by source openid
      .mockResolvedValueOnce(null) // username availability
    const created = user({
      id: 'new-user',
      wxWebOpenId: 'web-new',
      wxNickname: '微信小明',
      wxAvatarUrl: 'https://img.example/a.png'
    })
    prismaMock.user.create.mockResolvedValueOnce(created)
    prismaMock.user.findUniqueOrThrow.mockResolvedValueOnce(created)

    const result = await findOrCreateWechatUser({
      source: 'web',
      openid: 'web-new',
      nickname: '微信小明',
      avatarUrl: 'https://img.example/a.png'
    })

    expect(prismaMock.user.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        wxWebOpenId: 'web-new',
        wxNickname: '微信小明',
        wxAvatarUrl: 'https://img.example/a.png',
        wxProfileUpdatedAt: expect.any(Date)
      })
    })
    expect(result).toBe(created)
  })

  it('updates WeChat profile on an existing account when provided', async () => {
    const existing = user({ wxWebOpenId: 'web-openid' })
    prismaMock.user.findUnique.mockResolvedValueOnce(existing)
    familyMock.listChildren.mockResolvedValueOnce([{ id: 'child-1', name: '我' }])
    const updated = user({ wxWebOpenId: 'web-openid', wxNickname: '新昵称' })
    prismaMock.user.update.mockResolvedValueOnce(updated)

    const result = await findOrCreateWechatUser({
      source: 'web',
      openid: 'web-openid',
      nickname: '新昵称'
    })

    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { wxNickname: '新昵称', wxProfileUpdatedAt: expect.any(Date) }
    })
    expect(result).toBe(updated)
  })

  it('re-reads the existing account after a create race (P2002)', async () => {
    const raced = user({ wxOaOpenId: 'oa-race' })
    prismaMock.user.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(raced)
    prismaMock.user.create.mockRejectedValueOnce(Object.assign(new Error('unique'), { code: 'P2002' }))
    familyMock.listChildren.mockResolvedValueOnce([{ id: 'child-1', name: '我' }])

    const result = await findOrCreateWechatUser({ source: 'oa', openid: 'oa-race' })

    expect(result).toBe(raced)
    expect(familyMock.createChild).not.toHaveBeenCalled()
  })

  it('follows mergedIntoId when the account found by openid was merged', async () => {
    const merged = user({ id: 'old', wxOaOpenId: 'oa-merged', mergedIntoId: 'u1' })
    const target = user({ id: 'u1', wxOaOpenId: 'oa-merged' })
    prismaMock.user.findUnique
      .mockResolvedValueOnce(merged) // by source openid
      .mockResolvedValueOnce(target) // mergedIntoId target
    familyMock.listChildren.mockResolvedValueOnce([{ id: 'child-1', name: '我' }])

    const result = await findOrCreateWechatUser({ source: 'oa', openid: 'oa-merged' })

    expect(result).toBe(target)
    expect(prismaMock.user.create).not.toHaveBeenCalled()
  })
})

describe('phone sms login', () => {
  it('logs in by verified phone and records mobile vs desktop source', async () => {
    smsMock.assertPhoneLoginSms.mockResolvedValue('13800138000')
    const existing = user({ phone: '13800138000', isGuest: false })
    prismaMock.user.findUnique.mockResolvedValueOnce(existing)
    prismaMock.user.update.mockResolvedValue(existing)

    const result = await loginWithPhone('13800138000', '123456', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile',
      ip: '1.2.3.4'
    })

    expect(smsMock.assertPhoneLoginSms).toHaveBeenCalledWith('13800138000', '123456')
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { lastLoginAt: expect.any(Date), lastLoginSource: 'phone_mobile' }
    })
    expect(sessionMock.issueSessionTokens).toHaveBeenCalledWith(existing, {
      userAgent: expect.stringContaining('iPhone'),
      ip: '1.2.3.4'
    })
    expect(result).toMatchObject({ accessToken: 'access', refreshToken: 'refresh' })

    vi.clearAllMocks()
    smsMock.assertPhoneLoginSms.mockResolvedValue('13800138000')
    prismaMock.user.findUnique.mockResolvedValueOnce(existing)
    prismaMock.user.update.mockResolvedValue(existing)
    sessionMock.issueSessionTokens.mockResolvedValue({
      accessToken: 'access',
      refreshToken: 'refresh'
    })
    await loginWithPhone('13800138000', '123456', { userAgent: 'Mozilla/5.0 Windows', ip: '' })
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { lastLoginAt: expect.any(Date), lastLoginSource: 'phone_desktop' }
    })
  })

  it('follows mergedIntoId to the retained account after phone login', async () => {
    smsMock.assertPhoneLoginSms.mockResolvedValue('13800138000')
    const merged = user({
      id: 'old',
      phone: '13800138000',
      isGuest: false,
      mergedIntoId: 'u1'
    })
    const target = user({ id: 'u1', phone: '13800138000', isGuest: false })
    prismaMock.user.findUnique
      .mockResolvedValueOnce(merged) // by phone
      .mockResolvedValueOnce(target) // mergedIntoId target
    prismaMock.user.update.mockResolvedValue(target)

    const result = await loginWithPhone('13800138000', '123456')
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { lastLoginAt: expect.any(Date), lastLoginSource: 'phone_desktop' }
    })
    expect(sessionMock.issueSessionTokens).toHaveBeenCalledWith(target, undefined)
    expect(result).toMatchObject({ accessToken: 'access', refreshToken: 'refresh' })
  })

  it('rejects missing, disabled, or 2FA accounts', async () => {
    smsMock.assertPhoneLoginSms.mockResolvedValue('13800138000')
    prismaMock.user.findUnique.mockResolvedValueOnce(null)
    await expect(loginWithPhone('13800138000', '123456')).rejects.toThrow('该手机号还没有注册')

    prismaMock.user.findUnique.mockResolvedValueOnce(
      user({ phone: '13800138000', disabledAt: new Date() })
    )
    await expect(loginWithPhone('13800138000', '123456')).rejects.toThrow('账号已被禁用')

    prismaMock.user.findUnique.mockResolvedValueOnce(
      user({ phone: '13800138000', twoFactorEnabled: true })
    )
    await expect(loginWithPhone('13800138000', '123456')).rejects.toThrow('两步验证')
    expect(sessionMock.issueSessionTokens).not.toHaveBeenCalled()
  })
})

describe('wechat session login', () => {
  it('issues a session and returns the family-shaped user', async () => {
    const existing = user({ wxOaOpenId: 'oa-openid' })
    prismaMock.user.findUnique.mockResolvedValueOnce(existing)

    const result = await loginWithWechatIdentity(
      { source: 'oa', openid: 'oa-openid' },
      { userAgent: 'ua', ip: '1.2.3.4' }
    )

    expect(sessionMock.issueSessionTokens).toHaveBeenCalledWith(existing, {
      userAgent: 'ua',
      ip: '1.2.3.4'
    })
    expect(result).toMatchObject({
      accessToken: 'access',
      refreshToken: 'refresh',
      user: { id: 'u1', activeLearnerId: 'child-1', activeRole: 'student' }
    })
  })

  it('keeps mini-program guest login working with the stub code exchange', async () => {
    vi.stubEnv('WECHAT_MP_SECRET', '')
    vi.stubEnv('WECHAT_LOGIN_STUB', 'true')
    const existing = user({ wxOpenId: 'wx_stub-code-123456' })
    prismaMock.user.findUnique.mockResolvedValueOnce(existing)

    const result = await wechatGuestLogin('stub-code-123456')

    expect(prismaMock.user.findUnique).toHaveBeenCalledWith({
      where: { wxOpenId: 'wx_stub-code-123456' }
    })
    expect(result).toMatchObject({ accessToken: 'access', refreshToken: 'refresh' })
  })
})
