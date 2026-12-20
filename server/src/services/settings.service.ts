import prisma from '../prisma/client'
import { TtlCache } from '../utils/ttl-cache'
import { clearBillingPlansCache } from './billing.service'
import { ensureClassCapacityPlans } from './class-capacity-plans.service'
import {
  CLASS_CAPACITY_KIND,
  CLASS_CAPACITY_SUBJECT,
  CLASS_CAPACITY_TIERS,
  CLASS_VIP_CODE_DAYS,
  CLASS_VIP_CODE_PLAN_CODES,
  CLASS_VIP_CODE_TYPES,
  DEFAULT_CLASS_CAPACITY_PRICES,
  DEFAULT_CLASS_VIP_CODE_PRICES,
  classCapacityPlanCode,
  isClassCapacityTier,
  type ClassVipCodeType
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

export interface ClassVipCodePrice {
  month: number
  year: number
}

export async function getClassVipCodePrices(): Promise<ClassVipCodePrice> {
  await ensureClassCapacityPlans()
  const codes = CLASS_VIP_CODE_TYPES.map(type => CLASS_VIP_CODE_PLAN_CODES[type])
  const rows = await prisma.membershipPlan.findMany({
    where: { code: { in: codes } },
    select: { code: true, priceCents: true }
  })
  const priceMap = new Map(rows.map(row => [row.code, row.priceCents]))
  return {
    month:
      priceMap.get(CLASS_VIP_CODE_PLAN_CODES.month) ?? DEFAULT_CLASS_VIP_CODE_PRICES.month,
    year: priceMap.get(CLASS_VIP_CODE_PLAN_CODES.year) ?? DEFAULT_CLASS_VIP_CODE_PRICES.year
  }
}

export interface ClassVipCodePackage {
  type: ClassVipCodeType
  code: string
  name: string
  description: string
  days: number
  priceCents: number
}

/** 班级 VIP 激活码额度套餐（给 App 购买页展示）。 */
export async function listClassVipCodePackages(): Promise<ClassVipCodePackage[]> {
  const prices = await getClassVipCodePrices()
  return CLASS_VIP_CODE_TYPES.map(type => {
    const days = CLASS_VIP_CODE_DAYS[type]
    const label = type === 'month' ? '月卡' : '年卡'
    return {
      type,
      code: CLASS_VIP_CODE_PLAN_CODES[type],
      name: `班级VIP${label}激活码`,
      description: `${days} 天 VIP，可绑定 1 名成员`,
      days,
      priceCents: prices[type]
    }
  })
}

export interface AppSettings {
  classDailyZhidou: number
  classDefaultCapacity: number
  classCapacityPrices: ClassCapacityPrice[]
  classVipCodePrices: ClassVipCodePrice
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
    classCapacityPrices,
    classVipCodePrices
  ] = await Promise.all([
    getClassDailyZhidou(),
    getClassDefaultCapacity(),
    getClassCapacityPrices(),
    getClassVipCodePrices()
  ])
  return { classDailyZhidou, classDefaultCapacity, classCapacityPrices, classVipCodePrices }
}

export interface AppSettingsPatch {
  classDailyZhidou?: number
  classDefaultCapacity?: number
  classCapacityPrices?: ClassCapacityPrice[]
  classVipCodePrices?: Partial<ClassVipCodePrice>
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
  if (patch.classVipCodePrices != null) {
    await ensureClassCapacityPlans()
    for (const type of CLASS_VIP_CODE_TYPES) {
      const price = patch.classVipCodePrices[type]
      if (price == null) continue
      await prisma.membershipPlan.update({
        where: { code: CLASS_VIP_CODE_PLAN_CODES[type] },
        data: { priceCents: Math.trunc(price) }
      })
    }
    clearBillingPlansCache()
  }
  return getAppSettings()
}
