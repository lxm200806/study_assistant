import { beforeEach, describe, expect, it, vi } from 'vitest'
import { todayKey } from '../utils/date-key'

const prismaMock = vi.hoisted(() => ({
  learner: { findUnique: vi.fn() },
  user: { findUnique: vi.fn(), update: vi.fn() },
  subscription: { findFirst: vi.fn() },
  classMember: { findMany: vi.fn() },
  vocabulary: { findUnique: vi.fn() },
  zhiDouCharge: { create: vi.fn() },
  zhiDouLedger: { create: vi.fn(), findMany: vi.fn() },
  $transaction: vi.fn()
}))

const settingsMock = vi.hoisted(() => ({
  getClassDailyZhidou: vi.fn()
}))

vi.mock('../prisma/client', () => ({ default: prismaMock }))
vi.mock('./settings.service', () => settingsMock)

import { chargeZhidou, getZhidouStatus } from './zhidou.service'

const today = todayKey()

function freeUser(zhidou: number, grantedOn = today) {
  return { zhidou, zhidouGrantedOn: grantedOn, isAdmin: false, plan: 'free', planExpiresAt: null, isGuest: false }
}

beforeEach(() => {
  vi.clearAllMocks()
  prismaMock.learner.findUnique.mockResolvedValue({ id: 'learner-1', accountId: 'acc' })
  prismaMock.subscription.findFirst.mockResolvedValue(null)
  prismaMock.classMember.findMany.mockResolvedValue([])
  prismaMock.vocabulary.findUnique.mockResolvedValue({ word: 'apple', displayWord: 'apple' })
  prismaMock.user.update.mockImplementation(async ({ data }: { data: { zhidou: number } }) => ({ zhidou: data.zhidou }))
  prismaMock.zhiDouLedger.create.mockResolvedValue({ id: 'entry-1' })
  prismaMock.zhiDouCharge.create.mockResolvedValue({})
  settingsMock.getClassDailyZhidou.mockResolvedValue(200)
  prismaMock.$transaction.mockImplementation(async (work: unknown) => {
    if (typeof work === 'function') return work(prismaMock)
    return Promise.all(work as Promise<unknown>[])
  })
})

describe('知豆流水', () => {
  it('每天第一次查询送 50 并记一笔每日赠送', async () => {
    prismaMock.user.findUnique.mockResolvedValue(freeUser(10, ''))
    const status = await getZhidouStatus('learner-1')
    expect(status.balance).toBe(60)
    expect(prismaMock.zhiDouLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        accountId: 'acc',
        delta: 50,
        balanceAfter: 60,
        reason: 'daily',
        note: ''
      })
    })
  })

  it('认读答错扣 10，并记下单词', async () => {
    prismaMock.user.findUnique.mockResolvedValue(freeUser(50))
    const status = await chargeZhidou('learner-1', { kind: 'recognition', wordId: 'w1', wrong: true })
    expect(status.balance).toBe(40)
    expect(prismaMock.zhiDouLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        accountId: 'acc',
        delta: -10,
        balanceAfter: 40,
        reason: 'wrong',
        wordLabel: 'apple'
      })
    })
  })

  it('会员答错不扣，也不写流水', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ ...freeUser(50), isAdmin: true })
    const status = await chargeZhidou('learner-1', { kind: 'recognition', wordId: 'w1', wrong: true })
    expect(status.balance).toBe(50)
    expect(prismaMock.zhiDouLedger.create).not.toHaveBeenCalled()
    expect(prismaMock.user.update).not.toHaveBeenCalled()
  })

  it('拼写同一个词同一天第二次答错不再扣、不再记', async () => {
    prismaMock.user.findUnique.mockResolvedValue(freeUser(50))
    prismaMock.zhiDouCharge.create.mockRejectedValue(Object.assign(new Error('dup'), { code: 'P2002' }))
    const status = await chargeZhidou('learner-1', {
      kind: 'spelling',
      wordId: 'w1',
      mode: 'dictation',
      wrong: true
    })
    expect(status.balance).toBe(50)
    expect(prismaMock.zhiDouLedger.create).not.toHaveBeenCalled()
  })

  it('跟写答错不记流水', async () => {
    prismaMock.user.findUnique.mockResolvedValue(freeUser(50))
    await chargeZhidou('learner-1', { kind: 'spelling', wordId: 'w1', mode: 'follow', wrong: true })
    expect(prismaMock.zhiDouLedger.create).not.toHaveBeenCalled()
    expect(prismaMock.zhiDouCharge.create).not.toHaveBeenCalled()
  })
})

describe('班级知豆', () => {
  it('班级非会员每天发 50 + 配置的班级加成并记备注', async () => {
    prismaMock.user.findUnique.mockResolvedValue(freeUser(0, ''))
    prismaMock.classMember.findMany.mockResolvedValue([{ removedAt: null, vipExpiresAt: null }])
    settingsMock.getClassDailyZhidou.mockResolvedValue(200)
    const status = await getZhidouStatus('learner-1')
    expect(status).toMatchObject({ balance: 250, member: false, canPlay: true })
    expect(prismaMock.zhiDouLedger.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        accountId: 'acc',
        delta: 250,
        balanceAfter: 250,
        reason: 'daily',
        note: '班级加成 +200'
      })
    })
  })

  it('班级加成跟随运维配置', async () => {
    prismaMock.user.findUnique.mockResolvedValue(freeUser(0, ''))
    prismaMock.classMember.findMany.mockResolvedValue([{ removedAt: null, vipExpiresAt: null }])
    settingsMock.getClassDailyZhidou.mockResolvedValue(300)
    const status = await getZhidouStatus('learner-1')
    expect(status.balance).toBe(350)
  })

  it('游客加入班级也按每日班级规则发放', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ ...freeUser(0, 'guest'), isGuest: true })
    prismaMock.classMember.findMany.mockResolvedValue([{ removedAt: null, vipExpiresAt: null }])
    const status = await getZhidouStatus('learner-1')
    expect(status.balance).toBe(250)
  })

  it('班级 VIP 不每日发放也不扣豆', async () => {
    prismaMock.user.findUnique.mockResolvedValue(freeUser(0, ''))
    prismaMock.classMember.findMany.mockResolvedValue([
      { removedAt: null, vipExpiresAt: new Date(Date.now() + 86_400_000) }
    ])
    const status = await getZhidouStatus('learner-1')
    expect(status).toMatchObject({ balance: 0, member: true, canPlay: true })
    expect(prismaMock.zhiDouLedger.create).not.toHaveBeenCalled()

    const charged = await chargeZhidou('learner-1', {
      kind: 'recognition',
      wordId: 'w1',
      wrong: true
    })
    expect(charged.balance).toBe(0)
    expect(prismaMock.user.update).not.toHaveBeenCalled()
    expect(prismaMock.zhiDouLedger.create).not.toHaveBeenCalled()
  })

  it('已退出班级的成员有未到期 VIP 仍算会员，但不享班级加成', async () => {
    prismaMock.user.findUnique.mockResolvedValue(freeUser(0, ''))
    prismaMock.classMember.findMany.mockResolvedValue([
      { removedAt: new Date(), vipExpiresAt: new Date(Date.now() + 86_400_000) }
    ])
    const status = await getZhidouStatus('learner-1')
    expect(status).toMatchObject({ balance: 0, member: true, canPlay: true })
    expect(prismaMock.zhiDouLedger.create).not.toHaveBeenCalled()
  })

  it('普通会员不再每日发放 50', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ ...freeUser(10, ''), isAdmin: true })
    const status = await getZhidouStatus('learner-1')
    expect(status).toMatchObject({ balance: 10, member: true, canPlay: true })
    expect(prismaMock.zhiDouLedger.create).not.toHaveBeenCalled()
  })
})
