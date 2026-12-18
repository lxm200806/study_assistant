export const ZHI_DOU_DAILY = 50
export const ZHI_DOU_PENALTY = 10

export function applyDailyGrant(balance: number, grantedOn: string, today: string, amount = ZHI_DOU_DAILY) {
  if (grantedOn === today) return { balance, grantedOn, granted: false }
  return { balance: balance + amount, grantedOn: today, granted: true }
}

/** 游客只在第一次领新用户知豆，之后不再按天补。 */
export function applyGuestGrant(balance: number, grantedOn: string, amount = ZHI_DOU_DAILY) {
  if (grantedOn.length > 0) return { balance, grantedOn, granted: false }
  return { balance: balance + amount, grantedOn: 'guest', granted: true }
}

export function applyPenalty(balance: number, amount = ZHI_DOU_PENALTY) {
  return Math.max(0, balance - amount)
}

/** 跟写、闪记是学习，不扣。默写、听写答错才扣。 */
export function spellingShouldCharge(mode: string, wrong: boolean) {
  return wrong && (mode === 'recall' || mode === 'dictation')
}

export interface DailyGrantPlanInput {
  balance: number
  grantedOn: string
  today: string
  isGuest: boolean
  isMember: boolean
  /** 是否属于任一班级（活跃成员，含游客） */
  inClass: boolean
  /** 运维配置的班级每日额外知豆（多班不叠加） */
  classDailyZhidou: number
}

export interface DailyGrantPlan {
  granted: boolean
  balance: number
  grantedOn: string
  amount: number
  /** 本次发放中包含的班级加成部分 */
  classBonus: number
}

/**
 * 每日知豆发放规则：
 * - 会员（普通 VIP / 管理员 / 班级 VIP）不发放每日知豆
 * - 在班级里的非会员（含游客）：每天发 基础 50 + 班级加成，多班不叠加
 * - 不在班级的游客：只发一次新手知豆
 * - 不在班级的普通账号：每天发 50
 */
export function planDailyGrant(input: DailyGrantPlanInput): DailyGrantPlan {
  if (input.isMember) {
    return {
      granted: false,
      balance: input.balance,
      grantedOn: input.grantedOn,
      amount: 0,
      classBonus: 0
    }
  }
  if (input.inClass) {
    const extra = Math.max(0, input.classDailyZhidou)
    const amount = ZHI_DOU_DAILY + extra
    const grant = applyDailyGrant(input.balance, input.grantedOn, input.today, amount)
    return {
      ...grant,
      amount: grant.granted ? amount : 0,
      classBonus: grant.granted ? extra : 0
    }
  }
  if (input.isGuest) {
    const grant = applyGuestGrant(input.balance, input.grantedOn)
    return { ...grant, amount: grant.granted ? ZHI_DOU_DAILY : 0, classBonus: 0 }
  }
  const grant = applyDailyGrant(input.balance, input.grantedOn, input.today)
  return { ...grant, amount: grant.granted ? ZHI_DOU_DAILY : 0, classBonus: 0 }
}
