import { generateKeyPairSync } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => ({
  membershipPlan: { findFirst: vi.fn(), findMany: vi.fn(), upsert: vi.fn(), updateMany: vi.fn() },
  paymentOrder: {
    create: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    findUniqueOrThrow: vi.fn()
  },
  paymentRefund: {
    create: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn()
  },
  subscription: { findMany: vi.fn(), updateMany: vi.fn() },
  entitlementGrant: { findMany: vi.fn(), deleteMany: vi.fn() },
  creditLedger: { aggregate: vi.fn() },
  creditWallet: { findUnique: vi.fn() },
  user: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  $transaction: vi.fn()
}))

const seedMock = vi.hoisted(() => ({
  seedEntitlementCatalogOnce: vi.fn()
}))

const activationMock = vi.hoisted(() => ({
  activatePlanInTx: vi.fn(),
  addCreditsInTx: vi.fn(),
  invalidatePermissionCache: vi.fn()
}))

vi.mock('../prisma/client', () => ({ default: prismaMock }))
vi.mock('../entitlements/seed', () => seedMock)
vi.mock('../entitlements/entitlement.service', () => activationMock)

import {
  clearBillingPlansCache,
  closePaymentOrder,
  createPaymentOrder,
  createWechatPayment,
  listBillingPlans,
  payPaymentOrder,
  refundPaymentOrder,
  resolvePaymentProvider
} from './billing.service'
import { resetWechatPayClient } from './wechat-pay.service'

function plan(overrides: Record<string, unknown> = {}) {
  return {
    code: 'english_core_month',
    name: '英语全科会员',
    kind: 'subscription',
    subject: 'english',
    groupKey: 'english.plan',
    days: 30,
    priceCents: 2_990,
    creditAmount: 0,
    permissions: [
      { permissionKey: 'english.books.all', limitValue: null, period: null }
    ],
    ...overrides
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PAYMENT_PROVIDER', 'mock')
  vi.stubEnv('ALLOW_MOCK_PAYMENT', 'false')
  seedMock.seedEntitlementCatalogOnce.mockResolvedValue(undefined)
  activationMock.activatePlanInTx.mockResolvedValue('sub-1')
  resetWechatPayClient()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('resolvePaymentProvider', () => {
  it('allows mock outside production', () => {
    expect(resolvePaymentProvider()).toBe('mock')
  })

  it('rejects mock in production unless explicitly allowed', () => {
    vi.stubEnv('NODE_ENV', 'production')
    expect(() => resolvePaymentProvider()).toThrow('PAYMENT_PROVIDER_NOT_CONFIGURED')
  })

  it('allows mock in production when ALLOW_MOCK_PAYMENT=true', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('ALLOW_MOCK_PAYMENT', 'true')
    expect(resolvePaymentProvider()).toBe('mock')
  })

  it('rejects wechat when merchant config is incomplete', () => {
    vi.stubEnv('PAYMENT_PROVIDER', 'wechat')
    expect(() => resolvePaymentProvider()).toThrow('WECHAT_PAY_NOT_CONFIGURED')
  })

  it('accepts wechat when merchant config is complete', () => {
    vi.stubEnv('PAYMENT_PROVIDER', 'wechat')
    vi.stubEnv('WECHAT_PAY_MCHID', 'mch-1')
    vi.stubEnv('WECHAT_PAY_APPID', 'wx-app')
    vi.stubEnv('WECHAT_PAY_API_V3_KEY', 'x'.repeat(32))
    vi.stubEnv('WECHAT_PAY_MCH_SERIAL_NO', 'serial-1')
    vi.stubEnv('WECHAT_PAY_PRIVATE_KEY', 'dummy-private-key')
    vi.stubEnv('WECHAT_PAY_NOTIFY_URL', 'https://example.com/api/billing/wechat/notify')
    vi.stubEnv('WECHAT_PAY_PLATFORM_CERTS', '{"platform-1":"dummy-cert"}')

    expect(resolvePaymentProvider()).toBe('wechat')
  })

  it('rejects unknown providers', () => {
    vi.stubEnv('PAYMENT_PROVIDER', 'alipay')
    expect(() => resolvePaymentProvider()).toThrow('PAYMENT_PROVIDER_NOT_CONFIGURED')
  })
})

describe('payment orders', () => {
  it('refuses to create orders in production when mock is disabled', async () => {
    vi.stubEnv('NODE_ENV', 'production')

    await expect(createPaymentOrder('u1', 'premium_month')).rejects.toThrow(
      'PAYMENT_PROVIDER_NOT_CONFIGURED'
    )
    expect(prismaMock.membershipPlan.findFirst).not.toHaveBeenCalled()
    expect(prismaMock.paymentOrder.create).not.toHaveBeenCalled()
  })

  it('creates mock orders with a plan snapshot', async () => {
    prismaMock.membershipPlan.findFirst.mockResolvedValue(plan())
    prismaMock.paymentOrder.create.mockResolvedValue({ id: 'order-1' })

    const order = await createPaymentOrder('u1', 'english_core_month')

    expect(order).toEqual({ id: 'order-1' })
    expect(prismaMock.paymentOrder.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'u1',
          planCode: 'english_core_month',
          amountCents: 2_990,
          provider: 'mock',
          planSnapshot: expect.objectContaining({ code: 'english_core_month' })
        })
      })
    )
  })

  it('rejects free or zero-price plans as unpurchasable', async () => {
    prismaMock.membershipPlan.findFirst.mockResolvedValue(
      plan({ code: 'free', kind: 'free', priceCents: 0 })
    )

    await expect(createPaymentOrder('u1', 'free')).rejects.toThrow('PLAN_NOT_PURCHASABLE')
  })

  it('refuses to pay a pending order in production when mock is disabled', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    prismaMock.paymentOrder.findFirst.mockResolvedValue({
      id: 'order-1',
      status: 'pending',
      plan: plan(),
      planSnapshot: null
    })

    await expect(payPaymentOrder('u1', 'order-1')).rejects.toThrow(
      'PAYMENT_PROVIDER_NOT_CONFIGURED'
    )
    expect(prismaMock.paymentOrder.updateMany).not.toHaveBeenCalled()
  })

  it('returns an already paid order even when mock is disabled', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    prismaMock.paymentOrder.findFirst.mockResolvedValue({ id: 'order-1', status: 'paid' })

    await expect(payPaymentOrder('u1', 'order-1')).resolves.toEqual({
      id: 'order-1',
      status: 'paid'
    })
    expect(prismaMock.paymentOrder.updateMany).not.toHaveBeenCalled()
  })

  it('pays a pending mock order and activates the plan entitlements', async () => {
    const now = new Date('2026-01-01T00:00:00.000Z')
    vi.useFakeTimers()
    vi.setSystemTime(now)

    const pendingOrder = {
      id: 'order-1',
      userId: 'u1',
      status: 'pending',
      amountCents: 2_990,
      provider: 'mock',
      plan: plan(),
      planSnapshot: null
    }
    prismaMock.paymentOrder.findFirst.mockResolvedValue(pendingOrder)
    prismaMock.paymentOrder.findUnique.mockResolvedValue(pendingOrder)
    prismaMock.$transaction.mockImplementation(async (callback: (tx: unknown) => unknown) =>
      callback(prismaMock)
    )
    prismaMock.paymentOrder.updateMany.mockResolvedValue({ count: 1 })
    prismaMock.paymentOrder.findUniqueOrThrow.mockResolvedValue({
      id: 'order-1',
      status: 'paid'
    })

    const result = await payPaymentOrder('u1', 'order-1')

    expect(result).toEqual({ id: 'order-1', status: 'paid' })
    expect(activationMock.activatePlanInTx).toHaveBeenCalledWith(
      prismaMock,
      'u1',
      expect.objectContaining({
        code: 'english_core_month',
        subject: 'english',
        kind: 'subscription'
      }),
      expect.objectContaining({ orderId: 'order-1', source: 'order' })
    )
  })
})

describe('payment order lifecycle', () => {
  it('reuses a pending order that is still within the pay window', async () => {
    prismaMock.membershipPlan.findFirst.mockResolvedValue(plan())
    prismaMock.paymentOrder.updateMany.mockResolvedValue({ count: 0 })
    prismaMock.paymentOrder.findFirst.mockResolvedValue({ id: 'order-1', status: 'pending' })

    const order = await createPaymentOrder('u1', 'english_core_month')

    expect(order).toEqual({ id: 'order-1', status: 'pending' })
    expect(prismaMock.paymentOrder.create).not.toHaveBeenCalled()
  })

  it('closes expired pending orders before creating a new one', async () => {
    prismaMock.membershipPlan.findFirst.mockResolvedValue(plan())
    prismaMock.paymentOrder.updateMany.mockResolvedValue({ count: 1 })
    prismaMock.paymentOrder.findFirst.mockResolvedValue(null)
    prismaMock.paymentOrder.create.mockResolvedValue({ id: 'order-2' })

    await createPaymentOrder('u1', 'english_core_month')

    expect(prismaMock.paymentOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'pending',
          payExpiresAt: { not: null, lte: expect.any(Date) }
        }),
        data: expect.objectContaining({ status: 'closed' })
      })
    )
    expect(prismaMock.paymentOrder.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ payExpiresAt: expect.any(Date) })
      })
    )
  })

  it('closes a pending order', async () => {
    const pending = {
      id: 'order-1',
      status: 'pending',
      provider: 'mock',
      plan: plan(),
      planSnapshot: null
    }
    prismaMock.paymentOrder.findFirst
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce({ ...pending, status: 'closed' })
    prismaMock.paymentOrder.updateMany.mockResolvedValue({ count: 1 })

    const order = await closePaymentOrder('u1', 'order-1')

    expect(order.status).toBe('closed')
    expect(prismaMock.paymentOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'order-1', status: 'pending' },
        data: expect.objectContaining({ status: 'closed' })
      })
    )
  })

  it('refuses to close a paid order', async () => {
    prismaMock.paymentOrder.findFirst.mockResolvedValue({ id: 'order-1', status: 'paid' })

    await expect(closePaymentOrder('u1', 'order-1')).rejects.toThrow('ORDER_ALREADY_PAID')
    expect(prismaMock.paymentOrder.updateMany).not.toHaveBeenCalled()
  })
})

describe('refunds', () => {
  function paidOrder(overrides: Record<string, unknown> = {}) {
    return {
      id: 'order-1',
      userId: 'u1',
      status: 'paid',
      provider: 'mock',
      amountCents: 2_990,
      refundedCents: 0,
      outTradeNo: null,
      planCode: 'english_core_month',
      plan: plan(),
      planSnapshot: null,
      ...overrides
    }
  }

  function processingRefund(overrides: Record<string, unknown> = {}) {
    return {
      id: 'refund-1',
      orderId: 'order-1',
      userId: 'u1',
      outRefundNo: 'refund-no-1',
      amountCents: 2_990,
      status: 'processing',
      provider: 'mock',
      providerRefundId: null,
      reason: '',
      ...overrides
    }
  }

  it('completes a full mock refund and revokes the order entitlements', async () => {
    const order = paidOrder()
    const refund = processingRefund()
    prismaMock.paymentOrder.findUnique
      .mockResolvedValueOnce(order)
      .mockResolvedValueOnce({ ...order, refundedCents: 2_990 })
    prismaMock.paymentOrder.updateMany.mockResolvedValue({ count: 1 })
    prismaMock.paymentRefund.create.mockResolvedValue(refund)
    prismaMock.paymentRefund.findUnique
      .mockResolvedValueOnce(refund)
      .mockResolvedValueOnce({ ...refund, status: 'succeeded', order })
    prismaMock.paymentRefund.updateMany.mockResolvedValue({ count: 1 })
    prismaMock.subscription.findMany.mockResolvedValue([{ id: 'sub-1' }])
    prismaMock.subscription.updateMany.mockResolvedValue({ count: 1 })
    prismaMock.entitlementGrant.deleteMany.mockResolvedValue({ count: 1 })
    prismaMock.entitlementGrant.findMany.mockResolvedValue([])
    prismaMock.creditLedger.aggregate.mockResolvedValue({ _sum: { delta: null } })
    prismaMock.user.updateMany.mockResolvedValue({ count: 1 })
    prismaMock.$transaction.mockImplementation(async (callback: (tx: unknown) => unknown) =>
      callback(prismaMock)
    )

    const result = await refundPaymentOrder('order-1', { reason: '测试退款' })

    expect(result.status).toBe('succeeded')
    expect(prismaMock.paymentOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { refundedCents: { increment: 2_990 } } })
    )
    expect(prismaMock.subscription.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'canceled' } })
    )
    expect(prismaMock.entitlementGrant.deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ sourceId: { in: ['sub-1'] } })
      })
    )
    expect(prismaMock.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { plan: 'free', planExpiresAt: null } })
    )
    expect(activationMock.addCreditsInTx).not.toHaveBeenCalled()
  })

  it('does not revoke entitlements for a partial refund', async () => {
    const order = paidOrder()
    const refund = processingRefund({ amountCents: 1_000 })
    prismaMock.paymentOrder.findUnique
      .mockResolvedValueOnce(order)
      .mockResolvedValueOnce({ ...order, refundedCents: 1_000 })
    prismaMock.paymentOrder.updateMany.mockResolvedValue({ count: 1 })
    prismaMock.paymentRefund.create.mockResolvedValue(refund)
    prismaMock.paymentRefund.findUnique
      .mockResolvedValueOnce(refund)
      .mockResolvedValueOnce({ ...refund, status: 'succeeded', order })
    prismaMock.paymentRefund.updateMany.mockResolvedValue({ count: 1 })
    prismaMock.$transaction.mockImplementation(async (callback: (tx: unknown) => unknown) =>
      callback(prismaMock)
    )

    const result = await refundPaymentOrder('order-1', { amountCents: 1_000 })

    expect(result.status).toBe('succeeded')
    expect(prismaMock.subscription.findMany).not.toHaveBeenCalled()
    expect(prismaMock.user.updateMany).not.toHaveBeenCalled()
  })

  it('rejects a refund larger than the remaining amount', async () => {
    prismaMock.paymentOrder.findUnique.mockResolvedValue(paidOrder({ refundedCents: 2_000 }))

    await expect(refundPaymentOrder('order-1', { amountCents: 1_000 })).rejects.toThrow(
      'REFUND_AMOUNT_EXCEEDED'
    )
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
  })

  it('refuses to refund an unpaid order', async () => {
    prismaMock.paymentOrder.findUnique.mockResolvedValue(paidOrder({ status: 'pending' }))

    await expect(refundPaymentOrder('order-1')).rejects.toThrow('ORDER_NOT_REFUNDABLE')
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
  })

  it('releases the reserved amount when WeChat rejects the refund request', async () => {
    for (const key of [
      'WECHAT_PAY_MCHID',
      'WECHAT_PAY_APPID',
      'WECHAT_PAY_API_V3_KEY',
      'WECHAT_PAY_MCH_SERIAL_NO',
      'WECHAT_PAY_PRIVATE_KEY',
      'WECHAT_PAY_PRIVATE_KEY_PATH',
      'WECHAT_PAY_NOTIFY_URL',
      'WECHAT_PAY_PLATFORM_CERTS',
      'WECHAT_PAY_PLATFORM_CERTS_PATH',
      'WECHAT_PAY_PLATFORM_CERT',
      'WECHAT_PAY_PLATFORM_SERIAL'
    ]) {
      vi.stubEnv(key, '')
    }

    const order = paidOrder({ provider: 'wechat', outTradeNo: 'trade-1' })
    const refund = processingRefund({ provider: 'wechat', amountCents: 500 })
    prismaMock.paymentOrder.findUnique.mockResolvedValue(order)
    prismaMock.paymentOrder.updateMany.mockResolvedValue({ count: 1 })
    prismaMock.paymentRefund.create.mockResolvedValue(refund)
    prismaMock.paymentRefund.findUnique.mockResolvedValue(refund)
    prismaMock.paymentRefund.updateMany.mockResolvedValue({ count: 1 })
    prismaMock.$transaction.mockImplementation(async (callback: (tx: unknown) => unknown) =>
      callback(prismaMock)
    )

    await expect(refundPaymentOrder('order-1', { amountCents: 500 })).rejects.toMatchObject({
      code: 'WECHAT_PAY_NOT_CONFIGURED'
    })

    expect(prismaMock.paymentRefund.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'failed' }) })
    )
    expect(prismaMock.paymentOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { refundedCents: { decrement: 500 } } })
    )
  })
})

describe('billing plans', () => {
  it('seeds the catalog, lists active plans and caches the result', async () => {
    clearBillingPlansCache()
    prismaMock.membershipPlan.findMany.mockResolvedValue([])

    await listBillingPlans()
    await listBillingPlans()
    expect(seedMock.seedEntitlementCatalogOnce).toHaveBeenCalled()
    // 一次在 ensureClassCapacityPlans 里查询已有班级团购包，一次是列表本身
    expect(prismaMock.membershipPlan.findMany).toHaveBeenCalledTimes(2)

    clearBillingPlansCache()
    await listBillingPlans()
    expect(prismaMock.membershipPlan.findMany).toHaveBeenCalledTimes(3)
  })
})

describe('wechat jsapi payment', () => {
  const merchantKeys = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  })

  function stubWechatEnv(extra: Record<string, string> = {}) {
    vi.stubEnv('PAYMENT_PROVIDER', 'wechat')
    vi.stubEnv('WECHAT_PAY_MCHID', 'mch-1')
    vi.stubEnv('WECHAT_PAY_APPID', 'wx-oa-1')
    vi.stubEnv('WECHAT_PAY_API_V3_KEY', 'x'.repeat(32))
    vi.stubEnv('WECHAT_PAY_MCH_SERIAL_NO', 'serial-1')
    vi.stubEnv('WECHAT_PAY_PRIVATE_KEY', merchantKeys.privateKey)
    vi.stubEnv('WECHAT_PAY_NOTIFY_URL', 'https://example.com/api/billing/wechat/notify')
    vi.stubEnv('WECHAT_PAY_PLATFORM_CERTS', '{"platform-1":"dummy-cert"}')
    vi.stubEnv('WECHAT_OA_SECRET', 'oa-secret')
    vi.stubEnv('WECHAT_MP_APPID', '')
    for (const [key, value] of Object.entries(extra)) vi.stubEnv(key, value)
    resetWechatPayClient()
  }

  function pendingOrder(overrides: Record<string, unknown> = {}) {
    return {
      id: 'order-1',
      userId: 'u1',
      status: 'pending',
      provider: 'wechat',
      amountCents: 2_990,
      planCode: 'english_core_month',
      payExpiresAt: new Date(Date.now() + 60_000),
      outTradeNo: null,
      channel: null,
      payAppId: null,
      prepayId: null,
      payerOpenId: null,
      codeUrl: null,
      h5Url: null,
      plan: plan(),
      planSnapshot: null,
      ...overrides
    }
  }

  it('requires the signed-in account to have an OA openid', async () => {
    stubWechatEnv()
    prismaMock.paymentOrder.findFirst.mockResolvedValue(pendingOrder())
    prismaMock.user.findUnique.mockResolvedValue({ wxOaOpenId: null })

    await expect(createWechatPayment('u1', 'order-1', 'jsapi')).rejects.toThrow(
      'WECHAT_OPENID_REQUIRED'
    )
    expect(prismaMock.paymentOrder.update).not.toHaveBeenCalled()
  })

  it('rejects JSAPI when the OA appid differs from the pay appid', async () => {
    stubWechatEnv({ WECHAT_OA_APPID: 'wx-other' })
    prismaMock.paymentOrder.findFirst.mockResolvedValue(pendingOrder())

    await expect(createWechatPayment('u1', 'order-1', 'jsapi')).rejects.toThrow(
      'WECHAT_JSAPI_NOT_CONFIGURED'
    )
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled()
  })

  it('creates a JSAPI prepay and persists payer openid', async () => {
    stubWechatEnv()
    prismaMock.paymentOrder.findFirst.mockResolvedValue(pendingOrder())
    prismaMock.user.findUnique.mockResolvedValue({ wxOaOpenId: 'openid-1' })
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ prepay_id: 'prepay-new' })
    }))
    vi.stubGlobal('fetch', fetchMock)
    resetWechatPayClient()

    const result = await createWechatPayment('u1', 'order-1', 'jsapi')

    expect(result).toMatchObject({
      channel: 'jsapi',
      appid: 'wx-oa-1',
      prepayId: 'prepay-new'
    })
    expect((result as { jsapi: { package: string } }).jsapi.package).toBe('prepay_id=prepay-new')
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain(
      '/v3/pay/transactions/jsapi'
    )
    expect(prismaMock.paymentOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'order-1' },
        data: expect.objectContaining({
          channel: 'jsapi',
          payAppId: 'wx-oa-1',
          prepayId: 'prepay-new',
          payerOpenId: 'openid-1',
          codeUrl: null,
          h5Url: null
        })
      })
    )
  })

  it('reuses a JSAPI prepay for the same payer and refreshes pay params', async () => {
    stubWechatEnv()
    prismaMock.paymentOrder.findFirst.mockResolvedValue(
      pendingOrder({
        channel: 'jsapi',
        payAppId: 'wx-oa-1',
        prepayId: 'prepay-old',
        payerOpenId: 'openid-1'
      })
    )
    prismaMock.user.findUnique.mockResolvedValue({ wxOaOpenId: 'openid-1' })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    resetWechatPayClient()

    const result = await createWechatPayment('u1', 'order-1', 'jsapi')

    expect(fetchMock).not.toHaveBeenCalled()
    expect(prismaMock.paymentOrder.update).not.toHaveBeenCalled()
    expect(result).toMatchObject({
      channel: 'jsapi',
      prepayId: 'prepay-old',
      jsapi: expect.objectContaining({ package: 'prepay_id=prepay-old', signType: 'RSA' })
    })
  })

  it('creates a new JSAPI prepay when the payer openid changed', async () => {
    stubWechatEnv()
    prismaMock.paymentOrder.findFirst.mockResolvedValue(
      pendingOrder({
        channel: 'jsapi',
        payAppId: 'wx-oa-1',
        prepayId: 'prepay-old',
        payerOpenId: 'old-openid'
      })
    )
    prismaMock.user.findUnique.mockResolvedValue({ wxOaOpenId: 'new-openid' })
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ prepay_id: 'prepay-new' })
    }))
    vi.stubGlobal('fetch', fetchMock)
    resetWechatPayClient()

    const result = await createWechatPayment('u1', 'order-1', 'jsapi')
    expect(result).toMatchObject({ prepayId: 'prepay-new' })
    expect(prismaMock.paymentOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ payerOpenId: 'new-openid' })
      })
    )
  })

  it('creates a mini-program prepay with the MP appid and wxOpenId', async () => {
    stubWechatEnv({ WECHAT_MP_APPID: 'wx-mp-1' })
    prismaMock.paymentOrder.findFirst.mockResolvedValue(pendingOrder())
    prismaMock.user.findUnique.mockResolvedValue({ wxOpenId: 'mp-openid' })
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ prepay_id: 'prepay-mp' })
    }))
    vi.stubGlobal('fetch', fetchMock)
    resetWechatPayClient()

    const result = await createWechatPayment('u1', 'order-1', 'miniprogram')

    expect(result).toMatchObject({
      channel: 'miniprogram',
      appid: 'wx-mp-1',
      prepayId: 'prepay-mp'
    })
    expect((result as { jsapi: { appId: string; package: string } }).jsapi).toMatchObject({
      appId: 'wx-mp-1',
      package: 'prepay_id=prepay-mp'
    })
    const [url, init] = (fetchMock.mock.calls[0] as unknown[]).slice(0, 2) as [
      string,
      { body: string }
    ]
    expect(url).toContain('/v3/pay/transactions/jsapi')
    expect(JSON.parse(init.body)).toMatchObject({
      appid: 'wx-mp-1',
      payer: { openid: 'mp-openid' }
    })
    expect(prismaMock.paymentOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'order-1' },
        data: expect.objectContaining({
          channel: 'miniprogram',
          payAppId: 'wx-mp-1',
          prepayId: 'prepay-mp',
          payerOpenId: 'mp-openid',
          codeUrl: null,
          h5Url: null
        })
      })
    )
  })

  it('requires WECHAT_MP_APPID for mini-program payments', async () => {
    stubWechatEnv({ WECHAT_MP_APPID: '' })
    prismaMock.paymentOrder.findFirst.mockResolvedValue(pendingOrder())

    await expect(createWechatPayment('u1', 'order-1', 'miniprogram')).rejects.toThrow(
      'WECHAT_MP_PAY_NOT_CONFIGURED'
    )
    expect(prismaMock.user.findUnique).not.toHaveBeenCalled()
  })

  it('requires a mini-program openid for mini-program payments', async () => {
    stubWechatEnv({ WECHAT_MP_APPID: 'wx-mp-1' })
    prismaMock.paymentOrder.findFirst.mockResolvedValue(pendingOrder())
    prismaMock.user.findUnique.mockResolvedValue({ wxOpenId: null })

    await expect(createWechatPayment('u1', 'order-1', 'miniprogram')).rejects.toThrow(
      'WECHAT_MP_OPENID_REQUIRED'
    )
    expect(prismaMock.paymentOrder.update).not.toHaveBeenCalled()
  })

  it('reuses a mini-program prepay for the same payer and refreshes pay params', async () => {
    stubWechatEnv({ WECHAT_MP_APPID: 'wx-mp-1' })
    prismaMock.paymentOrder.findFirst.mockResolvedValue(
      pendingOrder({
        channel: 'miniprogram',
        payAppId: 'wx-mp-1',
        prepayId: 'prepay-old',
        payerOpenId: 'mp-openid'
      })
    )
    prismaMock.user.findUnique.mockResolvedValue({ wxOpenId: 'mp-openid' })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    resetWechatPayClient()

    const result = await createWechatPayment('u1', 'order-1', 'miniprogram')

    expect(fetchMock).not.toHaveBeenCalled()
    expect(prismaMock.paymentOrder.update).not.toHaveBeenCalled()
    expect(result).toMatchObject({
      channel: 'miniprogram',
      appid: 'wx-mp-1',
      prepayId: 'prepay-old',
      jsapi: expect.objectContaining({ appId: 'wx-mp-1', package: 'prepay_id=prepay-old' })
    })
  })
})
