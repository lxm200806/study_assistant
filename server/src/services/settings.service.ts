import prisma from '../prisma/client'
import { TtlCache } from '../utils/ttl-cache'
import { clearBillingPlansCache } from './billing.service'
import { ensureClassCapacityPlans, syncClassVipCodePlans } from './class-capacity-plans.service'
import {
  CLASS_CAPACITY_KIND,
  CLASS_CAPACITY_SUBJECT,
  CLASS_CAPACITY_TIERS,
  CLASS_VIP_CODE_DAYS,
  CLASS_VIP_CODE_KIND,
  CLASS_VIP_CODE_MAX_QUANTITY,
  CLASS_VIP_CODE_MIN_QUANTITY,
  CLASS_VIP_CODE_TYPES,
  CLASS_VIP_NORMAL_PLAN_CODES,
  DEFAULT_CLASS_CAPACITY_PRICES,
  DEFAULT_CLASS_VIP_CODE_PACKAGES,
  DEFAULT_NORMAL_VIP_UNIT_PRICES,
  classCapacityPlanCode,
  classVipCodePlanCode,
  classVipPackageDescription,
  classVipPackageName,
  isClassCapacityTier,
  parseClassVipCodePlan,
  type ClassVipCodePackageConfig,
  type ClassVipCodePackageList,
  type ClassVipCodeType
} from './class-packages'

export const CLASS_DAILY_ZHIDOU_KEY = 'class.daily_zhidou'
export const DEFAULT_CLASS_DAILY_ZHIDOU = 200
export const MAX_CLASS_DAILY_ZHIDOU = 100_000

export const CLASS_DEFAULT_CAPACITY_KEY = 'class.default_capacity'
export const DEFAULT_CLASS_DEFAULT_CAPACITY = 10
export const MAX_CLASS_DEFAULT_CAPACITY = 1_000_000

export const CLASS_DEFAULT_GROUP_QUOTA_KEY = 'class.default_group_quota'
export const DEFAULT_CLASS_DEFAULT_GROUP_QUOTA = 1
export const MAX_CLASS_DEFAULT_GROUP_QUOTA = 100

export const ENGLISH_DAILY_NEW_WORD_TARGET_KEY = 'english.daily_new_word_target'
export const DEFAULT_ENGLISH_DAILY_NEW_WORD_TARGET = 30
export const MAX_ENGLISH_DAILY_NEW_WORD_TARGET = 200

export const SITE_ANNOUNCEMENT_KEY = 'site.announcement'
export const MAX_SITE_ANNOUNCEMENT_LENGTH = 500

export const SITE_FEATURE_FLAGS_KEY = 'site.feature_flags'
export const DEFAULT_FEATURE_FLAGS: Record<string, boolean> = {
  chat: true,
  speech: true,
  wechat_login: true,
  wechat_pay: true
}
const MAX_FEATURE_FLAG_KEYS = 30

const settingsCache = new TtlCache<string, number>(30_000)
const learnerDailyTargetCache = new TtlCache<string, number>(30_000)
const featureFlagsCache = new TtlCache<string, Record<string, boolean>>(10_000)

export function clearSettingsCache(): void {
  settingsCache.clear()
  learnerDailyTargetCache.clear()
  featureFlagsCache.clear()
}

async function getNumberSetting(key: string, fallback: number): Promise<number> {
  const cached = settingsCache.get(key)
  if (cached != null) return cached
  const row = await prisma.systemSetting.findUnique({ where: { key } })
  const parsed = row != null ? Number.parseInt(row.value, 10) : Number.NaN
  const value = Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
  settingsCache.set(key, value)
  return value
}

async function setNumberSetting(key: string, value: number): Promise<number> {
  await prisma.systemSetting.upsert({
    where: { key },
    create: { key, value: String(value) },
    update: { value: String(value) }
  })
  settingsCache.set(key, value)
  return value
}

export async function getClassDailyZhidou(): Promise<number> {
  return getNumberSetting(CLASS_DAILY_ZHIDOU_KEY, DEFAULT_CLASS_DAILY_ZHIDOU)
}

export async function getClassDefaultCapacity(): Promise<number> {
  return getNumberSetting(CLASS_DEFAULT_CAPACITY_KEY, DEFAULT_CLASS_DEFAULT_CAPACITY)
}

/** 每位群主默认可创建的班级数量（用户单独配置 classGroupQuota 时以用户配置为准）。 */
export async function getClassDefaultGroupQuota(): Promise<number> {
  return getNumberSetting(CLASS_DEFAULT_GROUP_QUOTA_KEY, DEFAULT_CLASS_DEFAULT_GROUP_QUOTA)
}

export async function getEnglishDailyNewWordTarget(): Promise<number> {
  return getNumberSetting(ENGLISH_DAILY_NEW_WORD_TARGET_KEY, DEFAULT_ENGLISH_DAILY_NEW_WORD_TARGET)
}

export async function getEnglishDailyNewWordTargetForLearner(learnerId: string): Promise<number> {
  const cached = learnerDailyTargetCache.get(learnerId)
  if (cached != null) return cached
  const learner = await prisma.learner.findUnique({
    where: { id: learnerId },
    select: { dailyNewWordTarget: true }
  })
  if (learner?.dailyNewWordTarget && learner.dailyNewWordTarget > 0) {
    const value = Math.min(MAX_ENGLISH_DAILY_NEW_WORD_TARGET, learner.dailyNewWordTarget)
    learnerDailyTargetCache.set(learnerId, value)
    return value
  }
  const value = await getEnglishDailyNewWordTarget()
  learnerDailyTargetCache.set(learnerId, value)
  return value
}

export function clearEnglishDailyNewWordTargetCache(learnerId?: string): void {
  if (learnerId) learnerDailyTargetCache.delete(learnerId)
  else learnerDailyTargetCache.clear()
}

export interface ClassCapacityPrice {
  members: number
  priceCents: number
}

export async function getClassCapacityPrices(): Promise<ClassCapacityPrice[]> {
  await ensureClassCapacityPlans()
  const codes = CLASS_CAPACITY_TIERS.map(classCapacityPlanCode)
  const rows = await prisma.membershipPlan.findMany({
    where: { code: { in: codes } },
    select: { code: true, priceCents: true }
  })
  const priceMap = new Map(rows.map(row => [row.code, row.priceCents]))
  return CLASS_CAPACITY_TIERS.map(members => ({
    members,
    priceCents: priceMap.get(classCapacityPlanCode(members)) ?? DEFAULT_CLASS_CAPACITY_PRICES[members]
  }))
}

/** 班级VIP团购包配置（按月卡/年卡分组，人数 + 总价）。 */
export async function getClassVipCodePackages(): Promise<ClassVipCodePackageList> {
  await ensureClassCapacityPlans()
  const rows = await prisma.membershipPlan.findMany({
    where: { kind: CLASS_VIP_CODE_KIND, active: true },
    select: { code: true, priceCents: true }
  })
  const result: ClassVipCodePackageList = { month: [], year: [] }
  for (const row of rows) {
    const parsed = parseClassVipCodePlan(row.code)
    if (!parsed) continue
    if (result[parsed.type].some(item => item.quantity === parsed.quantity)) continue
    result[parsed.type].push({ quantity: parsed.quantity, priceCents: row.priceCents })
  }
  for (const type of CLASS_VIP_CODE_TYPES) {
    if (result[type].length === 0) {
      result[type] = DEFAULT_CLASS_VIP_CODE_PACKAGES[type].map(item => ({ ...item }))
    }
    result[type].sort((a, b) => a.quantity - b.quantity)
  }
  return result
}

export interface ClassVipCodePackage {
  type: ClassVipCodeType
  quantity: number
  code: string
  name: string
  description: string
  days: number
  /** 实付总价（后台配置的团购价） */
  priceCents: number
  /** 原价总价：普通VIP单价（月卡 9.9 元/人、年卡 99 元/人）× 人数 */
  originalPriceCents: number
}

/** 班级 VIP 团购包列表（给 App 购买页展示，含原价用于显示折扣）。 */
export async function listClassVipCodePackages(): Promise<ClassVipCodePackage[]> {
  const normalCodes = CLASS_VIP_CODE_TYPES.map(type => CLASS_VIP_NORMAL_PLAN_CODES[type])
  const [packages, normalRows] = await Promise.all([
    getClassVipCodePackages(),
    prisma.membershipPlan.findMany({
      where: { code: { in: normalCodes } },
      select: { code: true, priceCents: true }
    })
  ])
  const normalPriceMap = new Map(normalRows.map(row => [row.code, row.priceCents]))
  const list: ClassVipCodePackage[] = []
  for (const type of CLASS_VIP_CODE_TYPES) {
    const unitPrice =
      normalPriceMap.get(CLASS_VIP_NORMAL_PLAN_CODES[type]) ??
      DEFAULT_NORMAL_VIP_UNIT_PRICES[type]
    for (const item of packages[type]) {
      list.push({
        type,
        quantity: item.quantity,
        code: classVipCodePlanCode(type, item.quantity),
        name: classVipPackageName(type, item.quantity),
        description: classVipPackageDescription(type, item.quantity),
        days: CLASS_VIP_CODE_DAYS[type],
        priceCents: item.priceCents,
        originalPriceCents: unitPrice * item.quantity
      })
    }
  }
  return list
}

export interface AppSettings {
  classDailyZhidou: number
  classDefaultCapacity: number
  classDefaultGroupQuota: number
  englishDailyNewWordTarget: number
  classCapacityPrices: ClassCapacityPrice[]
  classVipCodePackages: ClassVipCodePackageList
  announcement: string
  featureFlags: Record<string, boolean>
}

/** 站点公告（空字符串表示不展示）。 */
export async function getSiteAnnouncement(): Promise<string> {
  const row = await prisma.systemSetting.findUnique({ where: { key: SITE_ANNOUNCEMENT_KEY } })
  return (row?.value || '').trim().slice(0, MAX_SITE_ANNOUNCEMENT_LENGTH)
}

function sanitizeFeatureFlags(input: unknown): Record<string, boolean> {
  const result: Record<string, boolean> = { ...DEFAULT_FEATURE_FLAGS }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return result
  let count = 0
  for (const [rawKey, rawValue] of Object.entries(input as Record<string, unknown>)) {
    const key = rawKey.trim()
    if (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,39}$/.test(key) || typeof rawValue !== 'boolean') continue
    result[key] = rawValue
    count += 1
    if (count >= MAX_FEATURE_FLAG_KEYS) break
  }
  return result
}

/** 站点功能开关；未配置的开关默认开启。 */
export async function getSiteFeatureFlags(): Promise<Record<string, boolean>> {
  const cached = featureFlagsCache.get('flags')
  if (cached != null) return cached
  const row = await prisma.systemSetting.findUnique({ where: { key: SITE_FEATURE_FLAGS_KEY } })
  let parsed: unknown = null
  try {
    parsed = row?.value ? JSON.parse(row.value) : null
  } catch {
    parsed = null
  }
  const flags = sanitizeFeatureFlags(parsed)
  featureFlagsCache.set('flags', flags)
  return flags
}

export interface ClassCapacityPackage {
  code: string
  name: string
  description: string
  kind: string
  subject: string
  members: number
  priceCents: number
}

/** 班级扩容套餐（给 App 购买页展示）。 */
export async function listClassCapacityPackages(): Promise<ClassCapacityPackage[]> {
  const prices = await getClassCapacityPrices()
  return prices.map(item => ({
    code: classCapacityPlanCode(item.members),
    name: `班级扩容 +${item.members} 人`,
    description: `班级群成员容量 +${item.members} 人`,
    kind: CLASS_CAPACITY_KIND,
    subject: CLASS_CAPACITY_SUBJECT,
    members: item.members,
    priceCents: item.priceCents
  }))
}

export async function getAppSettings(): Promise<AppSettings> {
  const [
    classDailyZhidou,
    classDefaultCapacity,
    classDefaultGroupQuota,
    englishDailyNewWordTarget,
    classCapacityPrices,
    classVipCodePackages,
    announcement,
    featureFlags
  ] = await Promise.all([
    getClassDailyZhidou(),
    getClassDefaultCapacity(),
    getClassDefaultGroupQuota(),
    getEnglishDailyNewWordTarget(),
    getClassCapacityPrices(),
    getClassVipCodePackages(),
    getSiteAnnouncement(),
    getSiteFeatureFlags()
  ])
  return {
    classDailyZhidou,
    classDefaultCapacity,
    classDefaultGroupQuota,
    englishDailyNewWordTarget,
    classCapacityPrices,
    classVipCodePackages,
    announcement,
    featureFlags
  }
}

export interface AppSettingsPatch {
  classDailyZhidou?: number
  classDefaultCapacity?: number
  classDefaultGroupQuota?: number
  englishDailyNewWordTarget?: number
  classCapacityPrices?: ClassCapacityPrice[]
  classVipCodePackages?: ClassVipCodePackageList
  announcement?: string
  featureFlags?: Record<string, boolean>
}

function normalizeVipCodePackages(input: ClassVipCodePackageList): ClassVipCodePackageList {
  const normalized: ClassVipCodePackageList = { month: [], year: [] }
  for (const type of CLASS_VIP_CODE_TYPES) {
    const items = input[type]
    if (!Array.isArray(items) || items.length === 0) throw new Error('INVALID_VIP_CODE_PACKAGES')
    const seen = new Set<number>()
    const list: ClassVipCodePackageConfig[] = []
    for (const item of items) {
      const quantity = Math.trunc(item.quantity)
      const priceCents = Math.trunc(item.priceCents)
      if (
        !Number.isInteger(quantity) ||
        quantity < CLASS_VIP_CODE_MIN_QUANTITY ||
        quantity > CLASS_VIP_CODE_MAX_QUANTITY
      ) {
        throw new Error('INVALID_VIP_CODE_QUANTITY')
      }
      if (seen.has(quantity)) throw new Error('DUPLICATE_VIP_CODE_QUANTITY')
      if (!Number.isFinite(priceCents) || priceCents <= 0) throw new Error('INVALID_VIP_CODE_PRICE')
      seen.add(quantity)
      list.push({ quantity, priceCents })
    }
    normalized[type] = list.sort((a, b) => a.quantity - b.quantity)
  }
  return normalized
}

export async function updateAppSettings(patch: AppSettingsPatch): Promise<AppSettings> {
  if (patch.classDailyZhidou != null) {
    const value = Math.max(0, Math.min(MAX_CLASS_DAILY_ZHIDOU, Math.trunc(patch.classDailyZhidou)))
    await setNumberSetting(CLASS_DAILY_ZHIDOU_KEY, value)
  }
  if (patch.classDefaultCapacity != null) {
    const value = Math.max(
      0,
      Math.min(MAX_CLASS_DEFAULT_CAPACITY, Math.trunc(patch.classDefaultCapacity))
    )
    await setNumberSetting(CLASS_DEFAULT_CAPACITY_KEY, value)
  }
  if (patch.classDefaultGroupQuota != null) {
    const value = Math.max(
      0,
      Math.min(MAX_CLASS_DEFAULT_GROUP_QUOTA, Math.trunc(patch.classDefaultGroupQuota))
    )
    await setNumberSetting(CLASS_DEFAULT_GROUP_QUOTA_KEY, value)
  }
  if (patch.englishDailyNewWordTarget != null) {
    const value = Math.max(0, Math.min(MAX_ENGLISH_DAILY_NEW_WORD_TARGET, Math.trunc(patch.englishDailyNewWordTarget)))
    await setNumberSetting(ENGLISH_DAILY_NEW_WORD_TARGET_KEY, value)
  }
  if (patch.classCapacityPrices != null) {
    for (const item of patch.classCapacityPrices) {
      if (!isClassCapacityTier(item.members)) throw new Error('INVALID_CAPACITY_TIER')
    }
    await ensureClassCapacityPlans()
    for (const item of patch.classCapacityPrices) {
      await prisma.membershipPlan.update({
        where: { code: classCapacityPlanCode(item.members) },
        data: { priceCents: Math.trunc(item.priceCents) }
      })
    }
    clearBillingPlansCache()
  }
  if (patch.classVipCodePackages != null) {
    const packages = normalizeVipCodePackages(patch.classVipCodePackages)
    await syncClassVipCodePlans(packages)
    clearBillingPlansCache()
  }
  if (patch.announcement != null) {
    const value = String(patch.announcement).trim().slice(0, MAX_SITE_ANNOUNCEMENT_LENGTH)
    await prisma.systemSetting.upsert({
      where: { key: SITE_ANNOUNCEMENT_KEY },
      create: { key: SITE_ANNOUNCEMENT_KEY, value },
      update: { value }
    })
  }
  if (patch.featureFlags != null) {
    const flags = sanitizeFeatureFlags(patch.featureFlags)
    await prisma.systemSetting.upsert({
      where: { key: SITE_FEATURE_FLAGS_KEY },
      create: { key: SITE_FEATURE_FLAGS_KEY, value: JSON.stringify(flags) },
      update: { value: JSON.stringify(flags) }
    })
    featureFlagsCache.clear()
  }
  return getAppSettings()
}
