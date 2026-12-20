import { Prisma } from '@prisma/client'
import prisma from '../prisma/client'
import {
  CLASS_CAPACITY_KIND,
  CLASS_CAPACITY_SUBJECT,
  CLASS_CAPACITY_TIERS,
  CLASS_VIP_CODE_DAYS,
  CLASS_VIP_CODE_KIND,
  CLASS_VIP_CODE_PLAN_CODES,
  CLASS_VIP_CODE_TYPES,
  DEFAULT_CLASS_CAPACITY_PRICES,
  DEFAULT_CLASS_VIP_CODE_PRICES,
  classCapacityPlanCode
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
  for (let index = 0; index < CLASS_VIP_CODE_TYPES.length; index++) {
    const type = CLASS_VIP_CODE_TYPES[index]
    const code = CLASS_VIP_CODE_PLAN_CODES[type]
    const days = CLASS_VIP_CODE_DAYS[type]
    const label = type === 'month' ? '月卡' : '年卡'
    await upsertPlan(
      {
        code,
        name: `班级VIP${label}激活码`,
        kind: CLASS_VIP_CODE_KIND,
        subject: CLASS_CAPACITY_SUBJECT,
        groupKey: null,
        description: `可绑定 1 名成员的 ${days} 天 VIP 激活码`,
        days,
        priceCents: DEFAULT_CLASS_VIP_CODE_PRICES[type],
        creditAmount: 0,
        active: true,
        sortOrder: 200 + index
      },
      code
    )
  }
}

let classPlansPromise: Promise<void> | null = null

/** 幂等创建班级扩容套餐与班级VIP激活码套餐（不覆盖后台已配置的价格）。 */
export function ensureClassCapacityPlans(): Promise<void> {
  if (!classPlansPromise) {
    classPlansPromise = createClassPlans().catch(error => {
      classPlansPromise = null
      throw error
    })
  }
  return classPlansPromise
}
