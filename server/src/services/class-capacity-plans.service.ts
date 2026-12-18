import prisma from '../prisma/client'
import {
  CLASS_CAPACITY_KIND,
  CLASS_CAPACITY_SUBJECT,
  CLASS_CAPACITY_TIERS,
  DEFAULT_CLASS_CAPACITY_PRICES,
  classCapacityPlanCode
} from './class-packages'

/** 幂等创建班级扩容套餐（不覆盖后台已配置的价格）。 */
export async function ensureClassCapacityPlans(): Promise<void> {
  for (let index = 0; index < CLASS_CAPACITY_TIERS.length; index++) {
    const members = CLASS_CAPACITY_TIERS[index]
    const code = classCapacityPlanCode(members)
    await prisma.membershipPlan.upsert({
      where: { code },
      create: {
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
      update: {}
    })
  }
}
