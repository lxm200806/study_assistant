import { beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => ({
  user: {
    update: vi.fn()
  }
}))

const familyMock = vi.hoisted(() => ({
  createChild: vi.fn(),
  ensureActiveLearner: vi.fn(),
  listChildren: vi.fn(),
  setActiveLearner: vi.fn()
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

import { updateDisplayName } from './auth.service'

beforeEach(() => {
  vi.clearAllMocks()
  familyMock.ensureActiveLearner.mockResolvedValue({
    activeLearnerId: 'learner-1',
    learner: { id: 'learner-1', name: '小明', activeSubject: 'english' },
    children: [{ id: 'learner-1', name: '小明', activeSubject: 'english' }]
  })
})

describe('updateDisplayName', () => {
  it('trims and saves the account nickname', async () => {
    prismaMock.user.update.mockResolvedValue({
      id: 'u1',
      username: 'guest_abc',
      isAdmin: false,
      isGuest: true,
      hasOnboarded: true,
      plan: 'free',
      activeSubject: 'english',
      displayName: '张三',
      activeLearnerId: 'learner-1',
      activeRole: 'student'
    })

    const user = await updateDisplayName('u1', '  张三  ')

    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { displayName: '张三' }
    })
    expect(user.displayName).toBe('张三')
    expect(user.learner?.name).toBe('小明')
  })

  it('rejects blank or overlong nicknames without writing', async () => {
    await expect(updateDisplayName('u1', '   ')).rejects.toThrow('请填写 1–20 个字的昵称')
    await expect(updateDisplayName('u1', 'a'.repeat(21))).rejects.toThrow('请填写 1–20 个字的昵称')
    expect(prismaMock.user.update).not.toHaveBeenCalled()
  })
})
