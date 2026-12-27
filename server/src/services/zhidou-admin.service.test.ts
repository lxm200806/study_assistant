import { beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => ({
  $transaction: vi.fn(),
  user: { count: vi.fn(), findMany: vi.fn(), findUnique: vi.fn() },
  learner: { findMany: vi.fn() },
  zhiDouLedger: { findMany: vi.fn() },
  classGroup: { count: vi.fn() },
  authSession: { findMany: vi.fn() },
  paymentOrder: { findMany: vi.fn(), aggregate: vi.fn() }
}))

vi.mock('../prisma/client', () => ({ default: prismaMock }))
vi.mock('./settings.service', () => ({ getClassDefaultGroupQuota: vi.fn(async () => 1) }))

import { adjustUserZhidou, getAdminUser, listAdminUsers } from './zhidou-admin.service'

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

describe('admin user list and detail', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  function listRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 'user-1',
      username: 'guest_abc',
      displayName: '小明妈妈',
      wxNickname: '微信小明',
      wxAvatarUrl: 'https://img.example/a.png',
      phone: '13800138000',
      isGuest: true,
      zhidou: 50,
      plan: 'free',
      isAdmin: false,
      classOwnerEnabled: false,
      classGroupQuota: null,
      wxOpenId: 'mp-openid',
      wxOaOpenId: null,
      wxWebOpenId: null,
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      lastLoginAt: new Date('2026-12-27T08:00:00.000Z'),
      lastLoginSource: 'mp',
      lastPaidAt: new Date('2026-12-26T08:00:00.000Z'),
      _count: { learners: 1 },
      ...overrides
    }
  }

  it('lists users sorted by recent payment with nickname, learner count and WeChat binding flags', async () => {
    prismaMock.user.count.mockResolvedValue(1)
    prismaMock.user.findMany.mockResolvedValue([listRow()])

    const result = await listAdminUsers({ sort: 'recent_payment', page: 1, limit: 20, q: '' })

    expect(prismaMock.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ lastPaidAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
        where: {},
        skip: 0,
        take: 20
      })
    )
    expect(result.items[0]).toMatchObject({
      nickname: '小明妈妈',
      learnerCount: 1,
      lastLoginSource: 'mp',
      wechat: { miniProgram: true, officialAccount: false, websiteApp: false }
    })
  })

  it('defaults to recent login order and searches username/nickname/phone/wxNickname', async () => {
    prismaMock.user.count.mockResolvedValue(0)
    prismaMock.user.findMany.mockResolvedValue([])

    await listAdminUsers({ q: '小明' })

    expect(prismaMock.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ lastLoginAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
        where: {
          OR: [
            { username: { contains: '小明', mode: 'insensitive' } },
            { displayName: { contains: '小明', mode: 'insensitive' } },
            { phone: { contains: '小明', mode: 'insensitive' } },
            { wxNickname: { contains: '小明', mode: 'insensitive' } }
          ]
        }
      })
    )
  })

  it('returns full user detail with learners, WeChat profile, sessions and order summary', async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'user-1',
      username: 'guest_abc',
      displayName: '小明妈妈',
      wxOpenId: 'mp-openid',
      wxOaOpenId: null,
      wxWebOpenId: null,
      wxUnionId: 'union-1',
      wxNickname: '微信小明',
      wxAvatarUrl: 'https://img.example/a.png',
      wxProfileUpdatedAt: new Date('2026-12-20T00:00:00.000Z'),
      phone: '13800138000',
      isGuest: true,
      hasOnboarded: true,
      activeRole: 'student',
      activeSubject: 'english',
      plan: 'free',
      planExpiresAt: null,
      twoFactorEnabled: false,
      zhidou: 50,
      isAdmin: false,
      classOwnerEnabled: false,
      classGroupQuota: null,
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      lastLoginAt: new Date('2026-12-27T08:00:00.000Z'),
      lastLoginSource: 'mp',
      lastPaidAt: new Date('2026-12-26T08:00:00.000Z')
    })
    prismaMock.learner.findMany.mockResolvedValue([
      { id: 'l1', name: '小明', activeSubject: 'english', createdAt: new Date('2026-12-02T00:00:00.000Z') }
    ])
    prismaMock.zhiDouLedger.findMany.mockResolvedValue([])
    prismaMock.classGroup.count.mockResolvedValue(0)
    prismaMock.authSession.findMany.mockResolvedValue([
      {
        id: 's1',
        ip: '1.2.3.4',
        userAgent: 'MicroMessenger',
        createdAt: new Date('2026-12-27T08:00:00.000Z'),
        lastUsedAt: new Date('2026-12-27T08:00:00.000Z'),
        revokedAt: null
      }
    ])
    prismaMock.paymentOrder.findMany.mockResolvedValue([
      {
        id: 'order-1',
        planCode: 'english_core_month',
        amountCents: 2990,
        refundedCents: 0,
        status: 'paid',
        provider: 'wechat',
        channel: 'jsapi',
        createdAt: new Date('2026-12-26T08:00:00.000Z'),
        paidAt: new Date('2026-12-26T08:05:00.000Z'),
        plan: { name: '英语全科会员' }
      }
    ])
    prismaMock.paymentOrder.aggregate.mockResolvedValue({
      _count: { _all: 1 },
      _sum: { amountCents: 2990, refundedCents: 0 }
    })

    const detail = await getAdminUser('user-1')

    expect(detail).toMatchObject({
      nickname: '小明妈妈',
      learners: [{ id: 'l1', name: '小明', activeSubject: 'english' }],
      wechat: {
        bound: { miniProgram: true, officialAccount: false, websiteApp: false },
        miniProgramOpenId: 'mp-openid',
        unionId: 'union-1',
        nickname: '微信小明',
        avatarUrl: 'https://img.example/a.png'
      },
      recentSessions: [{ id: 's1', ip: '1.2.3.4', revoked: false }],
      ordersSummary: {
        paidCount: 1,
        paidTotalCents: 2990,
        refundedTotalCents: 0,
        netPaidCents: 2990
      }
    })
    expect(detail?.recentOrders[0]).toMatchObject({ id: 'order-1', planCode: 'english_core_month' })
  })
})
