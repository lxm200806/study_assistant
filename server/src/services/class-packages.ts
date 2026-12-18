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
