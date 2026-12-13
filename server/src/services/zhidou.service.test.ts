import { beforeEach, describe, expect, it, vi } from 'vitest'
import { todayKey } from '../utils/date-key'

const prismaMock = vi.hoisted(() => ({
  learner: { findUnique: vi.fn() },
  user: { findUnique: vi.fn(), update: vi.fn() },
  subscription: { findFirst: vi.fn() },
  vocabulary: { findUnique: vi.fn() },
  zhiDouCharge: { create: vi.fn() },
  zhiDouLedger: { create: vi.fn(), findMany: vi.fn() },
  $transaction: vi.fn()
}))

vi.mock('../prisma/client', () => ({ default: prismaMock }))

import { chargeZhidou, getZhidouStatus } from './zhidou.service'

const today = todayKey()

function freeUser(zhidou: number, grantedOn = today) {
  return { zhidou, zhidouGrantedOn: grantedOn, isAdmin: false, plan: 'free', planExpiresAt: null }
}

beforeEach(() => {
  vi.clearAllMocks()
  prismaMock.learner.findUnique.mockResolvedValue({ id: 'learner-1', accountId: 'acc' })
  prismaMock.subscription.findFirst.mockResolvedValue(null)
  prismaMock.vocabulary.findUnique.mockResolvedValue({ word: 'apple', displayWord: 'apple' })
  prismaMock.user.update.mockImplementation(async ({ data }: { data: { zhidou: number } }) => ({ zhidou: data.zhidou }))
  prismaMock.zhiDouLedger.create.mockResolvedValue({ id: 'entry-1' })
  prismaMock.zhiDouCharge.create.mockResolvedValue({})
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
        reason: 'daily'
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
