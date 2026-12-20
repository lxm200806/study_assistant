import { Prisma } from '@prisma/client'
import prisma from '../prisma/client'
import {
  CLASS_CAPACITY_KIND,
  CLASS_CAPACITY_SUBJECT,
  CLASS_CAPACITY_TIERS,
  CLASS_VIP_CODE_DAYS,
  CLASS_VIP_CODE_KIND,
  CLASS_VIP_CODE_TYPES,
  DEFAULT_CLASS_CAPACITY_PRICES,
  DEFAULT_CLASS_VIP_CODE_PACKAGES,
  LEGACY_CLASS_VIP_CODE_PLAN_CODES,
  classCapacityPlanCode,
  classVipCodePlanCode,
  classVipPackageDescription,
  classVipPackageName,
  parseClassVipCodePlan,
  type ClassVipCodePackageConfig,
  type ClassVipCodePackageList,
  type ClassVipCodeType
} from './class-packages'

async function upsertPlan(data: Prisma.MembershipPlanCreateInput, code: string): Promise<void> {
  try {
    await prisma.membershipPlan.upsert({
      where: { code },
      create: data,
      update: {}
    })
  } catch (error) {
    // 并发首次创建同一套餐时忽略唯一键冲突
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return
    throw error
  }
}

function classVipPackagePlanInput(
  type: ClassVipCodeType,
  item: ClassVipCodePackageConfig,
  sortOrder: number
): Prisma.MembershipPlanCreateInput {
  return {
    code: classVipCodePlanCode(type, item.quantity),
    name: classVipPackageName(type, item.quantity),
    kind: CLASS_VIP_CODE_KIND,
    subject: CLASS_CAPACITY_SUBJECT,
    groupKey: null,
    description: classVipPackageDescription(type, item.quantity),
    days: CLASS_VIP_CODE_DAYS[type],
    priceCents: item.priceCents,
    creditAmount: 0,
    active: true,
    sortOrder
  }
}

async function createClassPlans(): Promise<void> {
  for (let index = 0; index < CLASS_CAPACITY_TIERS.length; index++) {
    const members = CLASS_CAPACITY_TIERS[index]
    const code = classCapacityPlanCode(members)
    await upsertPlan(
      {
        code,
        name: `班级扩容 +${members} 人`,
        kind: CLASS_CAPACITY_KIND,
        subject: CLASS_CAPACITY_SUBJECT,
        groupKey: null,
        description: `班级群成员容量 +${members} 人`,
        days: 0,
        priceCents: DEFAULT_CLASS_CAPACITY_PRICES[members],
        creditAmount: 0,
        active: true,
        sortOrder: 100 + index
      },
      code
    )
  }

  // 旧的按单价售卖的激活码套餐停用（保留历史订单关联）
  await prisma.membershipPlan.updateMany({
    where: { code: { in: Object.values(LEGACY_CLASS_VIP_CODE_PLAN_CODES) } },
    data: { active: false }
  })

  // 每种类型：还没有任何生效的团购包时才创建默认档位；已由后台配置过的保持不动。
  const existing = await prisma.membershipPlan.findMany({
    where: { kind: CLASS_VIP_CODE_KIND, active: true },
    select: { code: true }
  })
  const activeCodes = new Set(existing.map(row => row.code))
  for (let typeIndex = 0; typeIndex < CLASS_VIP_CODE_TYPES.length; typeIndex++) {
    const type = CLASS_VIP_CODE_TYPES[typeIndex]
    const hasTier = [...activeCodes].some(code => parseClassVipCodePlan(code)?.type === type)
    if (hasTier) continue
    const defaults = DEFAULT_CLASS_VIP_CODE_PACKAGES[type]
    for (let index = 0; index < defaults.length; index++) {
      const item = defaults[index]
      const input = classVipPackagePlanInput(type, item, 200 + typeIndex * 100 + index)
      await upsertPlan(input, input.code)
      activeCodes.add(input.code)
    }
  }
}

let classPlansPromise: Promise<void> | null = null

/** 幂等创建班级扩容套餐与默认班级VIP团购包（不覆盖后台已配置的价格/档位）。 */
export function ensureClassCapacityPlans(): Promise<void> {
  if (!classPlansPromise) {
    classPlansPromise = createClassPlans().catch(error => {
      classPlansPromise = null
      throw error
    })
  }
  return classPlansPromise
}

/** 按后台配置同步班级VIP团购包计划：创建/更新各档，并把不在配置里的旧档位停用。 */
export async function syncClassVipCodePlans(packages: ClassVipCodePackageList): Promise<void> {
  await ensureClassCapacityPlans()
  const keepCodes = new Set<string>()
  for (let typeIndex = 0; typeIndex < CLASS_VIP_CODE_TYPES.length; typeIndex++) {
    const type = CLASS_VIP_CODE_TYPES[typeIndex]
    const items = packages[type]
    for (let index = 0; index < items.length; index++) {
      const item = items[index]
      const code = classVipCodePlanCode(type, item.quantity)
      keepCodes.add(code)
      const input = classVipPackagePlanInput(type, item, 200 + typeIndex * 100 + index)
      await prisma.membershipPlan.upsert({
        where: { code },
        create: input,
        update: {
          name: input.name,
          description: input.description,
          days: input.days,
          priceCents: input.priceCents,
          active: true,
          sortOrder: input.sortOrder
        }
      })
    }
  }
  const existing = await prisma.membershipPlan.findMany({
    where: { kind: CLASS_VIP_CODE_KIND },
    select: { code: true }
  })
  const staleCodes = existing.map(row => row.code).filter(code => !keepCodes.has(code))
  if (staleCodes.length > 0) {
    await prisma.membershipPlan.updateMany({
      where: { code: { in: staleCodes } },
      data: { active: false }
    })
  }
}
