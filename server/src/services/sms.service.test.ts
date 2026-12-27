import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => new Map<string, unknown>())
const kvMock = vi.hoisted(() => ({
  kvGet: vi.fn(async (key: string) => store.get(key) ?? null),
  kvSet: vi.fn(async (key: string, value: unknown) => {
    store.set(key, value)
  }),
  kvDelete: vi.fn(async (key: string) => {
    store.delete(key)
  })
}))
const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn() }
}))
const smsMock = vi.hoisted(() => ({ sendTencentSms: vi.fn() }))

vi.mock('../prisma/client', () => ({ default: prismaMock }))
vi.mock('./kv.service', () => kvMock)
vi.mock('./tencent-sms', () => smsMock)

import {
  assertBindPhoneSms,
  assertPhoneLoginSms,
  assertRegisterSms,
  sendBindPhoneSms,
  sendPhoneLoginSms,
  sendRegisterSms
} from './sms.service'

beforeEach(() => {
  vi.clearAllMocks()
  store.clear()
  vi.stubEnv('NODE_ENV', 'test')
  prismaMock.user.findUnique.mockResolvedValue(null)
})

describe('SMS purposes', () => {
  it('login SMS only sends to an existing, enabled account', async () => {
    await expect(sendPhoneLoginSms('13800138000')).rejects.toThrow('该手机号还没有注册')

    prismaMock.user.findUnique.mockResolvedValueOnce({ id: 'u1', disabledAt: new Date() })
    await expect(sendPhoneLoginSms('13800138000')).rejects.toThrow('账号已被禁用')

    prismaMock.user.findUnique.mockResolvedValueOnce({ id: 'u1', disabledAt: null })
    const sent = await sendPhoneLoginSms('13800138000')
    expect(sent.debugCode).toMatch(/^\d{6}$/)
    expect(store.has('sms:login:13800138000')).toBe(true)
    expect(await assertPhoneLoginSms('13800138000', sent.debugCode!)).toBe('13800138000')
    await expect(assertPhoneLoginSms('13800138000', sent.debugCode!)).rejects.toThrow('验证码不正确')
  })

  it('bind SMS sends regardless of ownership and is verified separately from login SMS', async () => {
    const sent = await sendBindPhoneSms('13800138000')
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled()
    expect(store.has('sms:bind:13800138000')).toBe(true)
    await expect(assertPhoneLoginSms('13800138000', sent.debugCode!)).rejects.toThrow('验证码不正确')
    expect(await assertBindPhoneSms('13800138000', sent.debugCode!)).toBe('13800138000')
  })

  it('keeps register SMS behavior and separate verification keys', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({ id: 'u1' })
    await expect(sendRegisterSms('13800138000')).rejects.toThrow('这个手机号已经注册')

    prismaMock.user.findUnique.mockResolvedValueOnce(null)
    const registerCode = await sendRegisterSms('13800138000')
    expect(store.has('sms:register:13800138000')).toBe(true)

    prismaMock.user.findUnique.mockResolvedValueOnce({ id: 'u1', disabledAt: null })
    const loginCode = await sendPhoneLoginSms('13800138000')
    expect(loginCode.debugCode).not.toBe(registerCode.debugCode)

    expect(await assertRegisterSms('13800138000', registerCode.debugCode!)).toBe('13800138000')
    expect(await assertPhoneLoginSms('13800138000', loginCode.debugCode!)).toBe('13800138000')
  })

  it('applies cooldown per purpose, so a login SMS does not block a bind SMS', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({ id: 'u1', disabledAt: null })
    await sendPhoneLoginSms('13800138000')
    prismaMock.user.findUnique.mockResolvedValueOnce({ id: 'u1', disabledAt: null })
    await expect(sendPhoneLoginSms('13800138000')).rejects.toThrow()
    const bind = await sendBindPhoneSms('13800138000')
    expect(bind.debugCode).toMatch(/^\d{6}$/)
  })
})
