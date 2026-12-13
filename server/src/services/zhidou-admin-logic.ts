export const ZHI_DOU_ADJUST_REASONS = {
  gift: { label: '活动赠送', sign: 1 },
  consume: { label: '消耗', sign: -1 },
  deduct: { label: '扣除', sign: -1 }
} as const

export type ZhiDouAdjustReason = keyof typeof ZHI_DOU_ADJUST_REASONS

export function planZhidouAdjust(balance: number, amount: number, reason: string) {
  const spec = ZHI_DOU_ADJUST_REASONS[reason as ZhiDouAdjustReason]
  if (!spec) throw new Error('INVALID_REASON')
  if (!Number.isInteger(amount) || amount < 1) throw new Error('INVALID_AMOUNT')
  const delta = spec.sign * amount
  const balanceAfter = balance + delta
  if (balanceAfter < 0) throw new Error('ZHI_DOU_NOT_ENOUGH')
  return { delta, balanceAfter, reason: reason as ZhiDouAdjustReason }
}
