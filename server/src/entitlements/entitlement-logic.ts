import type { Prisma } from '@prisma/client'
import type { PermissionKey } from './permissions'

export interface PermissionRule {
  key: string
  kind: string
  unit: string | null
  limitValue: number | null
  period: string | null
}

export interface EffectivePermission extends PermissionRule {
  active: boolean
  expiresAt: Date | null
  used: number
  remaining: number | null
  sources: string[]
}

export interface PlanActivation {
  code: string
  name: string
  kind: string
  subject: string
  groupKey: string | null
  days: number
  priceCents: number
  creditAmount: number
  permissions: Array<{
    permissionKey: string
    limitValue: number | null
    period: string | null
  }>
}

export interface GrantRecord {
  permissionKey: string
  sourceType: string
  endsAt: Date | null
  limitValue: number | null
  period: string | null
}

export interface CatalogPermissionLike {
  key: PermissionKey
  kind: string
  unit?: string | null
}

/** 配额周期键：day → YYYY-MM-DD，month → YYYY-MM，其余为终身 total。 */
export function periodKeyFor(period: string | null | undefined, now = new Date()): string {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  if (period === 'month') return `${year}-${month}`
  if (period === 'day') return `${year}-${month}-${day}`
  return 'total'
}

export function isActiveGrant(grant: Pick<GrantRecord, 'endsAt'>, now: Date): boolean {
  return !grant.endsAt || grant.endsAt > now
}

/** 多条授权的额度合并：任一不限量则不限量，否则取最大额度及其周期。 */
export function pickLimit(grants: GrantRecord[]): { limitValue: number | null; period: string | null } {
  if (grants.some(grant => grant.limitValue == null)) {
    return { limitValue: null, period: grants.find(grant => grant.limitValue == null)?.period || null }
  }
  return grants.reduce(
    (best, grant) => {
      if (best.limitValue == null || (grant.limitValue ?? 0) > best.limitValue) {
        return { limitValue: grant.limitValue, period: grant.period }
      }
      return best
    },
    { limitValue: grants[0]?.limitValue ?? null, period: grants[0]?.period ?? null } as {
      limitValue: number | null
      period: string | null
    }
  )
}

/** 多条授权的到期时间：任一永久（endsAt=null）则永久，否则取最晚到期。 */
export function mergeExpiry(grants: GrantRecord[]): Date | null {
  if (grants.some(grant => grant.endsAt == null)) return null
  const latest = grants.reduce<Date | null>(
    (max, grant) => (!max || (grant.endsAt && grant.endsAt > max) ? grant.endsAt : max),
    null
  )
  return latest
}

/** 管理员拥有全部目录权限（不限量、无到期、来源 admin）。 */
export function buildAdminPermissions(
  catalog: ReadonlyArray<CatalogPermissionLike>
): Record<string, EffectivePermission> {
  const permissions: Record<string, EffectivePermission> = {}
  for (const permission of catalog) {
    permissions[permission.key] = {
      key: permission.key,
      kind: permission.kind,
      unit: permission.unit ?? null,
      limitValue: null,
      period: null,
      active: true,
      expiresAt: null,
      used: 0,
      remaining: null,
      sources: ['admin']
    }
  }
  return permissions
}

/**
 * 账号级最终权限：免费套餐基线 + 有效付费授权。
 * 付费授权覆盖同名免费权限；sourceType=free 的授权记录不覆盖基线；过期授权忽略。
 */
export function buildEffectivePermissions(
  freeRules: PermissionRule[],
  grants: GrantRecord[],
  catalog: ReadonlyArray<CatalogPermissionLike>,
  now: Date
): Record<string, EffectivePermission> {
  const freeByKey = new Map(freeRules.map(rule => [rule.key, rule]))
  const catalogByKey = new Map(catalog.map(permission => [permission.key, permission]))
  const grantsByKey = new Map<string, GrantRecord[]>()
  for (const grant of grants) {
    if (!isActiveGrant(grant, now)) continue
    const list = grantsByKey.get(grant.permissionKey) || []
    list.push(grant)
    grantsByKey.set(grant.permissionKey, list)
  }

  const permissions: Record<string, EffectivePermission> = {}
  for (const free of freeRules) {
    permissions[free.key] = {
      ...free,
      active: true,
      expiresAt: null,
      used: 0,
      remaining: free.limitValue == null ? null : free.limitValue,
      sources: ['free']
    }
  }

  for (const [key, keyGrants] of grantsByKey) {
    const paid = keyGrants.filter(grant => grant.sourceType !== 'free')
    if (!paid.length) continue
    const permission = catalogByKey.get(key as PermissionKey)
    const freeRule = freeByKey.get(key)
    const { limitValue, period } = pickLimit(paid)
    permissions[key] = {
      key,
      kind: permission?.kind || freeRule?.kind || 'access',
      unit: permission?.unit || freeRule?.unit || null,
      limitValue,
      period,
      active: true,
      expiresAt: mergeExpiry(paid),
      used: 0,
      remaining: limitValue == null ? null : limitValue,
      sources: [...new Set(paid.map(grant => grant.sourceType))]
    }
  }
  return permissions
}

/** 需要查询用量计数的配额周期键（去重）。 */
export function quotaPeriodKeys(permissions: Record<string, EffectivePermission>, now: Date): string[] {
  const keys = new Set<string>()
  for (const permission of Object.values(permissions)) {
    if (permission.active && permission.limitValue != null) {
      keys.add(periodKeyFor(permission.period, now))
    }
  }
  return [...keys]
}

/** 把用量计数写回带额度的权限上；permissionKey:periodKey 为计数键。 */
export function applyUsageCounters(
  permissions: Record<string, EffectivePermission>,
  usedByKey: Map<string, number>,
  now: Date
): void {
  for (const permission of Object.values(permissions)) {
    if (!permission.active || permission.limitValue == null) continue
    const used = usedByKey.get(`${permission.key}:${periodKeyFor(permission.period, now)}`) || 0
    permission.used = used
    permission.remaining = Math.max(0, permission.limitValue - used)
  }
}

export function planSnapshot(plan: PlanActivation): Prisma.InputJsonValue {
  return {
    code: plan.code,
    name: plan.name,
    kind: plan.kind,
    subject: plan.subject,
    groupKey: plan.groupKey,
    days: plan.days,
    priceCents: plan.priceCents,
    creditAmount: plan.creditAmount,
    permissions: plan.permissions
  } as Prisma.InputJsonValue
}

/** 订阅到期时间：同 groupKey 续费从当前到期时间顺延，否则从现在起算。 */
export function computeSubscriptionEndsAt(
  now: Date,
  days: number,
  currentEndsAt?: Date | null
): Date {
  if (currentEndsAt && currentEndsAt > now) {
    return new Date(currentEndsAt.getTime() + days * 86_400_000)
  }
  return new Date(now.getTime() + Math.max(0, days) * 86_400_000)
}

/** 兼容字段 User.planExpiresAt 的镜像值：取当前未过期镜像与最新订阅到期的较晚者。 */
export function mirrorPlanExpiry(
  now: Date,
  currentExpiresAt: Date | null | undefined,
  endsAt: Date
): Date {
  const current = currentExpiresAt && currentExpiresAt > now ? currentExpiresAt : now
  return new Date(Math.max(current.getTime(), endsAt.getTime()))
}
