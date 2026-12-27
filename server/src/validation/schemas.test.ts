import { describe, expect, it } from 'vitest'
import {
  adminClassPatchBodySchema,
  adminOrderListQuerySchema,
  adminRefundOrderBodySchema,
  adminSettingsPutBodySchema,
  adminUserListQuerySchema,
  adminUserPatchBodySchema,
  bookPreferencesBodySchema,
  bookSessionQuerySchema,
  chineseReviewBodySchema,
  classVipCodeCreateBodySchema,
  createClassGroupBodySchema,
  completeSessionBodySchema,
  credentialsBodySchema,
  practiceBodySchema,
  registerBodySchema,
  typingAnswerBodySchema,
  typingQueueQuerySchema
} from './schemas'

describe('validation schemas', () => {
  it('rejects missing credentials', () => {
    expect(credentialsBodySchema.safeParse({ username: 'a' }).success).toBe(false)
    expect(credentialsBodySchema.safeParse({ username: 'a', password: 'b' }).success).toBe(true)
  })

  it('treats phone verification as optional on register, but requires code when phone is present', () => {
    expect(registerBodySchema.safeParse({ username: 'a', password: '12345678' }).success).toBe(true)
    expect(
      registerBodySchema.safeParse({ username: 'a', password: '12345678', phone: '13800138000', code: '123456' })
        .success
    ).toBe(true)
    expect(
      registerBodySchema.safeParse({ username: 'a', password: '12345678', phone: '13800138000' }).success
    ).toBe(false)
    expect(registerBodySchema.safeParse({ username: 'a', password: '12345678', phone: '12345', code: '123456' }).success).toBe(
      false
    )
  })

  it('applies book session defaults and rejects unknown modes', () => {
    const parsed = bookSessionQuerySchema.parse({})
    expect(parsed.count).toBe(10)
    expect(parsed.mode).toBe('coverage')
    expect(bookSessionQuerySchema.safeParse({ mode: 'nope' }).success).toBe(false)
  })

  it('applies typing queue defaults', () => {
    const parsed = typingQueueQuerySchema.parse({})
    expect(parsed.source).toBe('smart')
    expect(parsed.mode).toBe('follow')
    expect(parsed.count).toBe(20)
  })

  it('requires a session token when completing a session', () => {
    const body = { bookCode: 'pep-g3a-2024', wordIds: ['w1'] }
    expect(completeSessionBodySchema.safeParse(body).success).toBe(false)
    expect(
      completeSessionBodySchema.safeParse({ ...body, sessionToken: 'token' }).success
    ).toBe(true)
  })

  it('validates practice and typing answers', () => {
    expect(practiceBodySchema.safeParse({ wordId: 'w1', type: 'reading', isCorrect: true }).success).toBe(true)
    expect(practiceBodySchema.safeParse({ wordId: 'w1', type: 'reading', isCorrect: true, familiar: false }).success).toBe(true)
    expect(practiceBodySchema.safeParse({ wordId: 'w1', type: 'all', isCorrect: true }).success).toBe(false)
    expect(typingAnswerBodySchema.safeParse({ wordId: 'w1', isCorrect: true }).success).toBe(true)
    expect(typingAnswerBodySchema.safeParse({ wordId: 'w1', isCorrect: true, mode: 'x' }).success).toBe(false)
  })

  it('validates Chinese review self rating', () => {
    expect(chineseReviewBodySchema.safeParse({ pointId: 'p1', selfRating: 'known' }).success).toBe(true)
    expect(chineseReviewBodySchema.safeParse({ pointId: 'p1', selfRating: '' }).success).toBe(true)
    expect(chineseReviewBodySchema.safeParse({ pointId: 'p1', selfRating: 'maybe' }).success).toBe(false)
  })

  it('validates book preferences payloads', () => {
    expect(bookPreferencesBodySchema.safeParse({ activeBookCode: 'mse-ket' }).success).toBe(true)
    expect(bookPreferencesBodySchema.safeParse({ unitBookCode: '' }).success).toBe(true)
    expect(bookPreferencesBodySchema.safeParse({ activeBookCode: '' }).success).toBe(false)
    expect(bookPreferencesBodySchema.safeParse({}).success).toBe(false)
  })

  it('validates class group payloads and admin patches', () => {
    expect(createClassGroupBodySchema.safeParse({ name: '三年级一班' }).success).toBe(true)
    expect(createClassGroupBodySchema.safeParse({ name: '   ' }).success).toBe(false)
    expect(classVipCodeCreateBodySchema.safeParse({ memberId: 'm1', type: 'month' }).success).toBe(true)
    expect(classVipCodeCreateBodySchema.safeParse({ memberId: 'm1', type: 'year' }).success).toBe(true)
    expect(classVipCodeCreateBodySchema.safeParse({ memberId: 'm1' }).success).toBe(false)
    expect(classVipCodeCreateBodySchema.safeParse({ memberId: 'm1', type: 'week' }).success).toBe(false)
    expect(adminSettingsPutBodySchema.safeParse({ classDailyZhidou: 200 }).success).toBe(true)
    expect(adminSettingsPutBodySchema.safeParse({ classDailyZhidou: -1 }).success).toBe(false)
    expect(adminSettingsPutBodySchema.safeParse({ classDefaultCapacity: 50 }).success).toBe(true)
    expect(adminSettingsPutBodySchema.safeParse({ classDefaultGroupQuota: 2 }).success).toBe(true)
    expect(adminSettingsPutBodySchema.safeParse({ classDefaultGroupQuota: -1 }).success).toBe(false)
    expect(
      adminSettingsPutBodySchema.safeParse({
        classCapacityPrices: [{ members: 100, priceCents: 150 }]
      }).success
    ).toBe(true)
    expect(
      adminSettingsPutBodySchema.safeParse({
        classVipCodePackages: {
          month: [{ quantity: 10, priceCents: 8900 }],
          year: [{ quantity: 10, priceCents: 89900 }]
        }
      }).success
    ).toBe(true)
    expect(
      adminSettingsPutBodySchema.safeParse({
        classVipCodePackages: {
          month: [{ quantity: 1, priceCents: 990 }],
          year: [{ quantity: 10, priceCents: 89900 }]
        }
      }).success
    ).toBe(false)
    expect(
      adminSettingsPutBodySchema.safeParse({
        classVipCodePackages: {
          month: [{ quantity: 10, priceCents: 0 }],
          year: [{ quantity: 10, priceCents: 89900 }]
        }
      }).success
    ).toBe(false)
    expect(adminSettingsPutBodySchema.safeParse({}).success).toBe(false)
    expect(adminClassPatchBodySchema.safeParse({ capacity: 50 }).success).toBe(true)
    expect(adminClassPatchBodySchema.safeParse({}).success).toBe(false)
    expect(adminUserPatchBodySchema.safeParse({ classOwnerEnabled: true }).success).toBe(true)
    expect(adminUserPatchBodySchema.safeParse({ displayName: '小明' }).success).toBe(true)
    expect(adminUserPatchBodySchema.safeParse({ classGroupQuota: 2 }).success).toBe(true)
    expect(adminUserPatchBodySchema.safeParse({ classGroupQuota: null }).success).toBe(true)
    expect(adminUserPatchBodySchema.safeParse({ classGroupQuota: -1 }).success).toBe(false)
    expect(adminUserPatchBodySchema.safeParse({}).success).toBe(false)
    expect(adminUserListQuerySchema.parse({}).sort).toBe('recent_login')
    expect(adminUserListQuerySchema.parse({ sort: 'recent_payment', limit: '50' })).toMatchObject({
      sort: 'recent_payment',
      page: 1,
      limit: 50
    })
    expect(adminUserListQuerySchema.safeParse({ sort: 'nope' }).success).toBe(false)
    expect(adminOrderListQuerySchema.parse({}).sort).toBe('recent_created')
    expect(adminOrderListQuerySchema.parse({ sort: 'recent_paid', status: 'paid' })).toMatchObject({
      sort: 'recent_paid',
      status: 'paid',
      page: 1,
      limit: 20
    })
    expect(adminRefundOrderBodySchema.safeParse({ reason: '无密码退款' }).success).toBe(false)
    expect(
      adminRefundOrderBodySchema.safeParse({ password: 'secret', reason: '重复购买' }).success
    ).toBe(true)
  })
})
