export function zhidouEntryTitle(reason: string, wordLabel: string) {
  if (reason === 'wrong') return wordLabel ? `答错 ${wordLabel}` : '答错'
  if (reason === 'daily') return '每日赠送'
  if (reason === 'gift') return '活动赠送'
  if (reason === 'deduct') return '扣除'
  if (reason === 'consume') return '消耗'
  return '知豆变动'
}
