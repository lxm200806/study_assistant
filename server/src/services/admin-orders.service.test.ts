import { beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => ({
  paymentOrder: {
    count: vi.fn(),
    findMany: vi.fn(),
    aggregate: vi.fn(),
    findUnique: vi.fn()
  },
  classGroup: { findUnique: vi.fn() }
}))

vi.mock('../prisma/client', () => ({ default: prismaMock }))

import { getAdminOrder, listAdminOrders } from './admin-orders.service'

const createdAt = new Date('2026-12-27T08:00:00.000Z')
const paidAt = new Date('2026-12-27T08:05:00.000Z')

function orderRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'order-1',
    planCode: 'english_core_month',
    amountCents: 2990,
    refundedCents: 0,
    status: 'paid',
    provider: 'wechat',
    providerOrderId: 'wx-1',
    outTradeNo: 'trade-1',
    channel: 'jsapi',
    payAppId: 'wx-app',
    prepayId: 'prepay-1',
    payerOpenId: 'openid-1',
    codeUrl: null,
    h5Url: null,
    payExpiresAt: createdAt,
    closedAt: null,
    classGroupId: null,
    classVipQuantity: null,
    planSnapshot: null,
    createdAt,
    paidAt,
    user: {
      id: 'user-1',
      username: 'u1',
      displayName: '小明妈妈',
      wxNickname: null,
      phone: '13800138000',
      isGuest: false,
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      lastLoginAt: createdAt,
      lastLoginSource: 'oa'
    },
    plan: {
      code: 'english_core_month',
      name: '英语全科会员',
      kind: 'subscription',
      subject: 'english',
      description: '',
      days: 30,
      priceCents: 2990,
      creditAmount: 0,
      permissions: [{ permissionKey: 'english.books.all', limitValue: null, period: null }]
    },
    refunds: [],
    ...overrides
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('listAdminOrders', () => {
  it('filters by search and status, sorts by paidAt desc nulls last, and maps rows', async () => {
    prismaMock.paymentOrder.count.mockResolvedValue(1)
    prismaMock.paymentOrder.findMany.mockResolvedValue([orderRow()])
    prismaMock.paymentOrder.aggregate.mockResolvedValue({
      _count: { _all: 1 },
      _sum: { amountCents: 2990, refundedCents: 500 }
    })

    const result = await listAdminOrders({
      q: '小明',
      status: 'paid',
      sort: 'recent_paid',
      page: 1,
      limit: 20
    })

    expect(prismaMock.paymentOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ paidAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
        where: expect.objectContaining({ status: 'paid', OR: expect.any(Array) }),
        skip: 0,
        take: 20
      })
    )
    expect(prismaMock.paymentOrder.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: 'paid' })
      })
    )
    expect(result.total).toBe(1)
    expect(result.summary).toEqual({
      paidCount: 1,
      paidAmountCents: 2990,
      refundedAmountCents: 500
    })
    expect(result.items[0]).toMatchObject({
      id: 'order-1',
      planName: '英语全科会员',
      channel: 'jsapi',
      refundableCents: 2990,
      user: { nickname: '小明妈妈', phone: '13800138000' }
    })
  })

  it('supports amount desc sorting and skips filters when query is empty', async () => {
    prismaMock.paymentOrder.count.mockResolvedValue(0)
    prismaMock.paymentOrder.findMany.mockResolvedValue([])
    prismaMock.paymentOrder.aggregate.mockResolvedValue({
      _count: { _all: 0 },
      _sum: { amountCents: null, refundedCents: null }
    })

    const result = await listAdminOrders({ sort: 'amount_desc' })

    expect(prismaMock.paymentOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ amountCents: 'desc' }, { createdAt: 'desc' }],
        where: {}
      })
    )
    expect(result.summary.paidAmountCents).toBe(0)
  })
})

describe('getAdminOrder', () => {
  it('returns order detail with payer, plan, refunds and class group', async () => {
    prismaMock.paymentOrder.findUnique.mockResolvedValue(
      orderRow({
        classGroupId: 'group-1',
        classVipQuantity: 5,
        refundedCents: 1000,
        refunds: [
          {
            id: 'refund-1',
            outRefundNo: 'refund-no-1',
            amountCents: 1000,
            status: 'succeeded',
            provider: 'wechat',
            providerRefundId: 'wx-refund-1',
            reason: '重复购买',
            failureReason: '',
            createdAt,
            succeededAt: paidAt
          }
        ]
      })
    )
    prismaMock.classGroup.findUnique.mockResolvedValue({
      id: 'group-1',
      name: '三年级一班',
      inviteCode: 'ABC123'
    })

    const detail = await getAdminOrder('order-1')

    expect(detail).not.toBeNull()
    expect(detail).toMatchObject({
      id: 'order-1',
      refundableCents: 1990,
      classGroup: { id: 'group-1', name: '三年级一班', inviteCode: 'ABC123' },
      user: { nickname: '小明妈妈', phone: '13800138000' },
      plan: {
        name: '英语全科会员',
        permissions: [{ permissionKey: 'english.books.all' }]
      }
    })
    expect(detail?.refunds).toHaveLength(1)
    expect(detail?.refunds[0]).toMatchObject({ id: 'refund-1', status: 'succeeded' })
  })

  it('returns null when the order does not exist', async () => {
    prismaMock.paymentOrder.findUnique.mockResolvedValue(null)
    expect(await getAdminOrder('missing')).toBeNull()
    expect(prismaMock.classGroup.findUnique).not.toHaveBeenCalled()
  })
})
