import prisma from '../prisma/client'
import { TtlCache } from '../utils/ttl-cache'
import { clearBillingPlansCache } from './billing.service'
import { ensureClassCapacityPlans } from './class-capacity-plans.service'
import {
  CLASS_CAPACITY_KIND,
  CLASS_CAPACITY_SUBJECT,
  CLASS_CAPACITY_TIERS,
  DEFAULT_CLASS_CAPACITY_PRICES,
  classCapacityPlanCode,
  isClassCapacityTier
} from './class-packages'

export const CLASS_DAILY_ZHIDOU_KEY = 'class.daily_zhidou'
export const DEFAULT_CLASS_DAILY_ZHIDOU = 200
export const MAX_CLASS_DAILY_ZHIDOU = 100_000

export const CLASS_DEFAULT_CAPACITY_KEY = 'class.default_capacity'
export const DEFAULT_CLASS_DEFAULT_CAPACITY = 10
export const MAX_CLASS_DEFAULT_CAPACITY = 1_000_000

const settingsCache = new TtlCache<string, number>(30_000)

export function clearSettingsCache(): void {
  settingsCache.clear()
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

export interface AppSettings {
  classDailyZhidou: number
  classDefaultCapacity: number
  classCapacityPrices: ClassCapacityPrice[]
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
  const [classDailyZhidou, classDefaultCapacity, classCapacityPrices] = await Promise.all([
    getClassDailyZhidou(),
    getClassDefaultCapacity(),
    getClassCapacityPrices()
  ])
  return { classDailyZhidou, classDefaultCapacity, classCapacityPrices }
}

export interface AppSettingsPatch {
  classDailyZhidou?: number
  classDefaultCapacity?: number
  classCapacityPrices?: ClassCapacityPrice[]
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
  return getAppSettings()
}
