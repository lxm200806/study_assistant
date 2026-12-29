import { beforeEach, describe, expect, it, vi } from 'vitest'
import { todayKey } from '../utils/date-key'

const prismaMock = vi.hoisted(() => ({
  learner: { findUnique: vi.fn() },
  user: { findUnique: vi.fn(), update: vi.fn() },
  subscription: { findFirst: vi.fn() },
  classMember: { findMany: vi.fn() },
  vocabulary: { findMany: vi.fn() },
  zhiDouCharge: { findMany: vi.fn(), createMany: vi.fn() },
  zhiDouLedger: { create: vi.fn(), createMany: vi.fn(), findMany: vi.fn() },
  $transaction: vi.fn()
}))

const settingsMock = vi.hoisted(() => ({
  getClassDailyZhidou: vi.fn()
}))

vi.mock('../prisma/client', () => ({ default: prismaMock }))
vi.mock('./settings.service', () => settingsMock)

import { chargeZhidou, getZhidouStatus } from './zhidou.service'
import {
  flushZhidouForAccount,
  getPendingZhidouEvents,
  resetAccountRuntimeState
} from './account-runtime.service'

const today = todayKey()

function freeUser(zhidou: number, grantedOn = today) {
  return { zhidou, zhidouGrantedOn: grantedOn, isAdmin: false, plan: 'free', planExpiresAt: null, isGuest: false }
}

beforeEach(() => {
  resetAccountRuntimeState()
  vi.clearAllMocks()
  prismaMock.learner.findUnique.mockResolvedValue({ id: 'learner-1', accountId: 'acc' })
  prismaMock.subscription.findFirst.mockResolvedValue(null)
  prismaMock.classMember.findMany.mockResolvedValue([])
  prismaMock.vocabulary.findMany.mockResolvedValue([
    { id: 'w1', word: 'apple', displayWord: 'apple' }
  ])
  prismaMock.user.update.mockImplementation(async ({ data }: { data: { zhidou: number } }) => ({ zhidou: data.zhidou }))
  prismaMock.zhiDouLedger.create.mockResolvedValue({ id: 'entry-1' })
  prismaMock.zhiDouLedger.createMany.mockResolvedValue({ count: 1 })
  prismaMock.zhiDouLedger.findMany.mockResolvedValue([])
  prismaMock.zhiDouCharge.findMany.mockResolvedValue([])
  prismaMock.zhiDouCharge.createMany.mockResolvedValue({ count: 1 })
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

  it('认读答错先在内存扣 10，结算 flush 时入库并记下单词', async () => {
    prismaMock.user.findUnique.mockResolvedValue(freeUser(50))
    const status = await chargeZhidou('learner-1', { kind: 'recognition', wordId: 'w1', wrong: true })
    expect(status.balance).toBe(40)
    // 答题过程中不写库，等结算/flush 才落库。
    expect(prismaMock.user.update).not.toHaveBeenCalled()
    expect(prismaMock.zhiDouLedger.createMany).not.toHaveBeenCalled()

    await expect(flushZhidouForAccount('acc')).resolves.toBe(true)
    expect(getPendingZhidouEvents('acc')).toHaveLength(0)
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: 'acc' },
      data: { zhidou: 40 }
    })
    expect(prismaMock.zhiDouLedger.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          accountId: 'acc',
          delta: -10,
          balanceAfter: 40,
          reason: 'wrong',
          wordLabel: 'apple'
        })
      ],
      skipDuplicates: true
    })
  })

  it('会员答错不扣，也不写流水', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ ...freeUser(50), isAdmin: true })
    const status = await chargeZhidou('learner-1', { kind: 'recognition', wordId: 'w1', wrong: true })
    expect(status.balance).toBe(50)
    await expect(flushZhidouForAccount('acc')).resolves.toBe(true)
    expect(prismaMock.zhiDouLedger.createMany).not.toHaveBeenCalled()
    expect(prismaMock.user.update).not.toHaveBeenCalled()
  })

  it('拼写同一个词同一天第二次答错不再扣、不再记', async () => {
    prismaMock.user.findUnique.mockResolvedValue(freeUser(50))
    const first = await chargeZhidou('learner-1', {
      kind: 'spelling',
      wordId: 'w1',
      mode: 'dictation',
      wrong: true
    })
    expect(first.balance).toBe(40)
    const second = await chargeZhidou('learner-1', {
      kind: 'spelling',
      wordId: 'w1',
      mode: 'dictation',
      wrong: true
    })
    expect(second.balance).toBe(40)
    expect(getPendingZhidouEvents('acc')).toHaveLength(1)

    await flushZhidouForAccount('acc')
    expect(prismaMock.zhiDouCharge.createMany).toHaveBeenCalledWith({
      data: [{ learnerId: 'learner-1', wordId: 'w1', day: today }],
      skipDuplicates: true
    })
    expect(prismaMock.zhiDouLedger.createMany).toHaveBeenCalledTimes(1)
    expect(prismaMock.zhiDouLedger.createMany.mock.calls[0][0].data).toHaveLength(1)
  })

  it('跟写答错不记流水', async () => {
    prismaMock.user.findUnique.mockResolvedValue(freeUser(50))
    const status = await chargeZhidou('learner-1', { kind: 'spelling', wordId: 'w1', mode: 'follow', wrong: true })
    expect(status.balance).toBe(50)
    expect(getPendingZhidouEvents('acc')).toHaveLength(0)
    await flushZhidouForAccount('acc')
    expect(prismaMock.zhiDouLedger.createMany).not.toHaveBeenCalled()
    expect(prismaMock.zhiDouCharge.createMany).not.toHaveBeenCalled()
  })

  it('落库失败时放回待落库队列，后续 flush 重试成功', async () => {
    prismaMock.user.findUnique.mockResolvedValue(freeUser(50))
    await chargeZhidou('learner-1', { kind: 'recognition', wordId: 'w1', wrong: true })
    const original = prismaMock.$transaction.getMockImplementation()
    prismaMock.$transaction.mockImplementationOnce(async (work: unknown) => {
      if (typeof work === 'function') throw new Error('db down')
      return Promise.all(work as Promise<unknown>[])
    })

    await expect(flushZhidouForAccount('acc')).resolves.toBe(false)
    expect(getPendingZhidouEvents('acc')).toHaveLength(1)
    expect(prismaMock.user.update).not.toHaveBeenCalled()

    prismaMock.$transaction.mockImplementation(original)
    await expect(flushZhidouForAccount('acc')).resolves.toBe(true)
    expect(getPendingZhidouEvents('acc')).toHaveLength(0)
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: 'acc' },
      data: { zhidou: 40 }
    })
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
    expect(getPendingZhidouEvents('acc')).toHaveLength(0)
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
