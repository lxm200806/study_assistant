import { beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => ({
  $transaction: vi.fn()
}))

vi.mock('../prisma/client', () => ({ default: prismaMock }))

import { adjustUserZhidou } from './zhidou-admin.service'

function txOf(balance: number) {
  return {
    user: {
      findUnique: vi.fn().mockResolvedValue({ zhidou: balance, username: 'ming' }),
      update: vi.fn().mockImplementation(async ({ data }: { data: { zhidou: number } }) => ({ zhidou: data.zhidou }))
    },
    zhiDouLedger: {
      create: vi.fn().mockImplementation(async ({ data }: { data: { delta: number; balanceAfter: number; reason: string; note: string } }) => ({
        id: 'entry-1',
        ...data,
        createdAt: new Date('2026-12-13T09:00:00.000Z')
      }))
    }
  }
}

describe('adjustUserZhidou', () => {
  beforeEach(() => {
    prismaMock.$transaction.mockReset()
  })

  it('同一事务里改余额并写入流水', async () => {
    const tx = txOf(10)
    prismaMock.$transaction.mockImplementation(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx))

    const result = await adjustUserZhidou('admin-1', 'user-1', 20, 'gift', '春节活动')

    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { zhidou: 30 },
      select: { zhidou: true }
    })
    expect(tx.zhiDouLedger.create).toHaveBeenCalledWith({
      data: {
        accountId: 'user-1',
        actorId: 'admin-1',
        delta: 20,
        balanceAfter: 30,
        reason: 'gift',
        note: '春节活动'
      }
    })
    expect(result.balance).toBe(30)
    expect(result.entry.reason).toBe('gift')
  })

  it('余额不够时不改余额也不写流水', async () => {
    const tx = txOf(5)
    prismaMock.$transaction.mockImplementation(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx))

    await expect(adjustUserZhidou('admin-1', 'user-1', 10, 'deduct', '')).rejects.toThrow('ZHI_DOU_NOT_ENOUGH')
    expect(tx.user.update).not.toHaveBeenCalled()
    expect(tx.zhiDouLedger.create).not.toHaveBeenCalled()
  })
})
