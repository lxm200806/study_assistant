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
