import { describe, expect, it } from 'vitest'
import {
  applyUsageCounters,
  buildAdminPermissions,
  buildEffectivePermissions,
  computeSubscriptionEndsAt,
  isActiveGrant,
  mergeExpiry,
  mirrorPlanExpiry,
  periodKeyFor,
  pickLimit,
  planSnapshot,
  quotaPeriodKeys,
  type EffectivePermission,
  type GrantRecord,
  type PermissionRule,
  type PlanActivation
} from './entitlement-logic'
import { PERMISSIONS, PERMISSIONS_CATALOG } from './permissions'

const now = new Date(2026, 11, 24, 10, 0, 0)
const future = new Date(2027, 0, 1, 0, 0, 0)
const past = new Date(2026, 11, 1, 0, 0, 0)

function freeRule(overrides: Partial<PermissionRule> = {}): PermissionRule {
  return {
    key: PERMISSIONS.ENGLISH_RECOGNITION,
    kind: 'access',
    unit: null,
    limitValue: null,
    period: null,
    ...overrides
  }
}

function grant(overrides: Partial<GrantRecord> = {}): GrantRecord {
  return {
    permissionKey: PERMISSIONS.ENGLISH_RECOGNITION,
    sourceType: 'subscription',
    endsAt: future,
    limitValue: null,
    period: null,
    ...overrides
  }
}

function effective(overrides: Partial<EffectivePermission> = {}): EffectivePermission {
  return {
    key: 'a',
    kind: 'quota',
    unit: 'x',
    limitValue: 10,
    period: 'day',
    active: true,
    expiresAt: null,
    used: 0,
    remaining: 10,
    sources: ['free'],
    ...overrides
  }
}

describe('entitlement logic', () => {
  it('builds period keys for day, month and lifetime', () => {
    expect(periodKeyFor('day', now)).toBe('2026-12-24')
    expect(periodKeyFor('month', now)).toBe('2026-12')
    expect(periodKeyFor(null, now)).toBe('total')
    expect(periodKeyFor(undefined, now)).toBe('total')
    expect(periodKeyFor('year', now)).toBe('total')
  })

  it('checks active grants by expiry', () => {
    expect(isActiveGrant({ endsAt: null }, now)).toBe(true)
    expect(isActiveGrant({ endsAt: future }, now)).toBe(true)
    expect(isActiveGrant({ endsAt: past }, now)).toBe(false)
    expect(isActiveGrant({ endsAt: new Date(now.getTime()) }, now)).toBe(false)
  })

  it('merges limits and expiries across grants', () => {
    expect(pickLimit([])).toEqual({ limitValue: null, period: null })
    expect(
      pickLimit([
        grant({ limitValue: 5, period: 'day' }),
        grant({ limitValue: 10, period: 'month' }),
        grant({ limitValue: 3, period: 'day' })
      ])
    ).toEqual({ limitValue: 10, period: 'month' })
    expect(
      pickLimit([
        grant({ limitValue: 5, period: 'day' }),
        grant({ limitValue: null, period: 'total' })
      ])
    ).toEqual({ limitValue: null, period: 'total' })

    const early = new Date(2027, 0, 1)
    const later = new Date(2027, 5, 1)
    expect(mergeExpiry([grant({ endsAt: early }), grant({ endsAt: later })])).toEqual(later)
    expect(mergeExpiry([grant({ endsAt: early }), grant({ endsAt: null })])).toBeNull()
    expect(mergeExpiry([])).toBeNull()
  })

  it('grants every catalog permission to admins', () => {
    const permissions = buildAdminPermissions(PERMISSIONS_CATALOG)
    expect(Object.keys(permissions)).toHaveLength(PERMISSIONS_CATALOG.length)
    const books = permissions[PERMISSIONS.ENGLISH_BOOKS_ALL]
    expect(books).toMatchObject({
      key: PERMISSIONS.ENGLISH_BOOKS_ALL,
      kind: 'access',
      unit: null,
      limitValue: null,
      period: null,
      active: true,
      expiresAt: null,
      used: 0,
      remaining: null,
      sources: ['admin']
    })
  })

  it('applies free baseline and paid overrides', () => {
    const freeRules = [
      freeRule(),
      freeRule({
        key: PERMISSIONS.AI_CHAT_TEXT,
        kind: 'quota',
        unit: 'message',
        limitValue: 5,
        period: 'day'
      })
    ]
    const grants = [
      grant({
        permissionKey: PERMISSIONS.AI_CHAT_TEXT,
        sourceType: 'subscription',
        limitValue: 20,
        period: 'month'
      }),
      grant({
        permissionKey: PERMISSIONS.ENGLISH_BOOKS_ALL,
        sourceType: 'admin',
        endsAt: null
      }),
      grant({
        permissionKey: PERMISSIONS.ENGLISH_BOOKS_ALL,
        sourceType: 'referral',
        endsAt: future
      }),
      // free 来源的授权不覆盖免费基线
      grant({
        permissionKey: PERMISSIONS.ENGLISH_RECOGNITION,
        sourceType: 'free',
        limitValue: 99,
        period: 'day'
      }),
      // 已过期授权忽略
      grant({
        permissionKey: PERMISSIONS.STATS_WEEKLY,
        sourceType: 'trial',
        endsAt: past
      }),
      grant({ permissionKey: 'custom.unknown', sourceType: 'admin', endsAt: future })
    ]

    const permissions = buildEffectivePermissions(freeRules, grants, PERMISSIONS_CATALOG, now)

    expect(permissions[PERMISSIONS.AI_CHAT_TEXT]).toMatchObject({
      limitValue: 20,
      period: 'month',
      kind: 'quota',
      unit: 'message',
      expiresAt: future,
      remaining: 20,
      used: 0,
      sources: ['subscription']
    })
    expect(permissions[PERMISSIONS.ENGLISH_RECOGNITION]).toMatchObject({
      limitValue: null,
      period: null,
      sources: ['free'],
      remaining: null
    })
    expect(permissions[PERMISSIONS.ENGLISH_BOOKS_ALL]).toMatchObject({
      kind: 'access',
      unit: null,
      limitValue: null,
      expiresAt: null,
      remaining: null,
      sources: ['admin', 'referral']
    })
    expect(permissions[PERMISSIONS.STATS_WEEKLY]).toBeUndefined()
    expect(permissions['custom.unknown']).toMatchObject({
      kind: 'access',
      unit: null,
      expiresAt: future,
      sources: ['admin']
    })
  })

  it('computes quota period keys and applies usage counters', () => {
    const permissions: Record<string, EffectivePermission> = {
      a: effective({ key: 'a', period: 'day', limitValue: 5 }),
      b: effective({ key: 'b', period: 'month', limitValue: 5 }),
      c: effective({ key: 'c', limitValue: null, remaining: null, period: 'day' }),
      d: effective({ key: 'd', active: false, period: 'day' }),
      e: effective({ key: 'e', period: null, limitValue: 5 })
    }
    expect(quotaPeriodKeys(permissions, now).sort()).toEqual(['2026-12', '2026-12-24', 'total'])

    const usedByKey = new Map<string, number>([
      [`a:${periodKeyFor('day', now)}`, 7],
      [`b:${periodKeyFor('month', now)}`, 2],
      ['c:total', 9]
    ])
    applyUsageCounters(permissions, usedByKey, now)
    expect(permissions.a.used).toBe(7)
    expect(permissions.a.remaining).toBe(0)
    expect(permissions.b.used).toBe(2)
    expect(permissions.b.remaining).toBe(3)
    expect(permissions.c.used).toBe(0)
    expect(permissions.c.remaining).toBeNull()
    expect(permissions.d.used).toBe(0)
    expect(permissions.e.used).toBe(0)
    expect(permissions.e.remaining).toBe(5)
  })

  it('builds plan snapshots', () => {
    const plan: PlanActivation = {
      code: 'english_core_month',
      name: '英语核心月卡',
      kind: 'subscription',
      subject: 'english',
      groupKey: 'english.core',
      days: 30,
      priceCents: 3900,
      creditAmount: 0,
      permissions: [{ permissionKey: 'english.books.all', limitValue: null, period: null }]
    }
    expect(planSnapshot(plan)).toEqual(plan)
  })

  it('computes subscription renewal and mirrored expiry', () => {
    const DAY = 86_400_000
    expect(computeSubscriptionEndsAt(now, 30).getTime()).toBe(now.getTime() + 30 * DAY)
    expect(computeSubscriptionEndsAt(now, -5).getTime()).toBe(now.getTime())
    const activeEnd = new Date(now.getTime() + 10 * DAY)
    expect(computeSubscriptionEndsAt(now, 30, activeEnd).getTime()).toBe(activeEnd.getTime() + 30 * DAY)
    const pastEnd = new Date(now.getTime() - 10 * DAY)
    expect(computeSubscriptionEndsAt(now, 30, pastEnd).getTime()).toBe(now.getTime() + 30 * DAY)

    const endsAt = new Date(now.getTime() + 30 * DAY)
    const laterExisting = new Date(now.getTime() + 60 * DAY)
    const earlierExisting = new Date(now.getTime() + 5 * DAY)
    expect(mirrorPlanExpiry(now, laterExisting, endsAt).getTime()).toBe(laterExisting.getTime())
    expect(mirrorPlanExpiry(now, earlierExisting, endsAt).getTime()).toBe(endsAt.getTime())
    expect(mirrorPlanExpiry(now, past, endsAt).getTime()).toBe(endsAt.getTime())
    expect(mirrorPlanExpiry(now, null, new Date(now.getTime() - DAY)).getTime()).toBe(now.getTime())
  })
})
