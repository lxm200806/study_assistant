/** 班级扩容套餐：按名额分档，价格可由运维后台调整；每个班级每档只能购买一次。 */
export const CLASS_CAPACITY_KIND = 'class_capacity'
export const CLASS_CAPACITY_SUBJECT = 'class'
export const CLASS_CAPACITY_TIERS = [50, 100, 200, 500, 1000] as const
export const CLASS_CAPACITY_PLAN_PREFIX = 'class_capacity_'

/** 默认价格（分）：2.8 / 9.8 / 19.8 / 49.8 / 88 元 */
export const DEFAULT_CLASS_CAPACITY_PRICES: Record<number, number> = {
  50: 280,
  100: 980,
  200: 1980,
  500: 4980,
  1000: 8800
}

export function classCapacityPlanCode(members: number): string {
  return `${CLASS_CAPACITY_PLAN_PREFIX}${members}`
}

export function isClassCapacityTier(members: number): boolean {
  return (CLASS_CAPACITY_TIERS as readonly number[]).indexOf(members) >= 0
}

export function parseClassCapacityMembers(code: string): number | null {
  if (!code.startsWith(CLASS_CAPACITY_PLAN_PREFIX)) return null
  const raw = code.slice(CLASS_CAPACITY_PLAN_PREFIX.length)
  if (!/^\d+$/.test(raw)) return null
  const members = Number(raw)
  return Number.isInteger(members) && members > 0 ? members : null
}

/**
 * 班级 VIP 团购包：按月卡（30 天）/ 年卡（365 天）批量购买，人数 >= 2（不支持单人购买）。
 * 套餐代码：class_vip_code_<month|year>_<quantity>；套餐价格是该档总价（不是单价）。
 */
export const CLASS_VIP_CODE_KIND = 'class_vip_code'
export type ClassVipCodeType = 'month' | 'year'
export const CLASS_VIP_CODE_TYPES: ClassVipCodeType[] = ['month', 'year']
export const CLASS_VIP_CODE_DAYS: Record<ClassVipCodeType, number> = {
  month: 30,
  year: 365
}
export const CLASS_VIP_CODE_PLAN_PREFIX = 'class_vip_code_'
export const CLASS_VIP_CODE_MIN_QUANTITY = 2
export const CLASS_VIP_CODE_MAX_QUANTITY = 1000

/** 旧版按单价售卖的单人激活码套餐（只保留兼容历史订单/退款，置为 inactive）。 */
export const LEGACY_CLASS_VIP_CODE_PLAN_CODES: Record<ClassVipCodeType, string> = {
  month: 'class_vip_code_month',
  year: 'class_vip_code_year'
}

export interface ClassVipCodePackageConfig {
  quantity: number
  priceCents: number
}

export type ClassVipCodePackageList = Record<ClassVipCodeType, ClassVipCodePackageConfig[]>

/** 默认团购包（人数 + 总价，分），批量价低于普通 VIP 月卡 9.9 元 / 年卡 99 元。 */
export const DEFAULT_CLASS_VIP_CODE_PACKAGES: ClassVipCodePackageList = {
  month: [
    { quantity: 10, priceCents: 8900 },
    { quantity: 30, priceCents: 24900 },
    { quantity: 50, priceCents: 39900 }
  ],
  year: [
    { quantity: 10, priceCents: 89900 },
    { quantity: 30, priceCents: 249900 },
    { quantity: 50, priceCents: 399900 }
  ]
}

export function classVipCodeTypeLabel(type: ClassVipCodeType): string {
  return type === 'month' ? '月卡' : '年卡'
}

export function classVipCodePlanCode(type: ClassVipCodeType, quantity: number): string {
  return `${CLASS_VIP_CODE_PLAN_PREFIX}${type}_${quantity}`
}

export interface ParsedClassVipCodePlan {
  type: ClassVipCodeType
  quantity: number
}

/** 解析新版团购包计划代码；旧版单人套餐代码返回 null（用 classVipCodeTypeFromPlan 兼容识别类型）。 */
export function parseClassVipCodePlan(code: string): ParsedClassVipCodePlan | null {
  if (!code.startsWith(CLASS_VIP_CODE_PLAN_PREFIX)) return null
  const rest = code.slice(CLASS_VIP_CODE_PLAN_PREFIX.length)
  const match = /^(month|year)_(\d+)$/.exec(rest)
  if (!match) return null
  const quantity = Number(match[2])
  if (
    !Number.isInteger(quantity) ||
    quantity < CLASS_VIP_CODE_MIN_QUANTITY ||
    quantity > CLASS_VIP_CODE_MAX_QUANTITY
  ) {
    return null
  }
  return { type: match[1] as ClassVipCodeType, quantity }
}

export function classVipCodeTypeFromPlan(code: string): ClassVipCodeType | null {
  const parsed = parseClassVipCodePlan(code)
  if (parsed) return parsed.type
  for (const type of CLASS_VIP_CODE_TYPES) {
    if (LEGACY_CLASS_VIP_CODE_PLAN_CODES[type] === code) return type
  }
  return null
}

export function classVipPackageName(type: ClassVipCodeType, quantity: number): string {
  return `班级VIP${classVipCodeTypeLabel(type)} · ${quantity}人团购包`
}

export function classVipPackageDescription(type: ClassVipCodeType, quantity: number): string {
  const days = CLASS_VIP_CODE_DAYS[type]
  return `可激活 ${quantity} 名班级成员，每人 ${days} 天 VIP（共 ${quantity} 个激活码额度）`
}
