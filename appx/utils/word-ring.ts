import type { MapWordEntry } from '@/types/map'

type RingWord = Pick<
  MapWordEntry,
  'scorePracticed' | 'score' | 'recognizeScore' | 'writeScore' | 'dueInDays' | 'battery'
>

export function isWordDue(word: RingWord): boolean {
  return !!word.scorePracticed && word.dueInDays != null && word.dueInDays <= 0
}

/** 圆环是电量：数字和绿色弧都显示当前电量（随时间往下掉），该复习时整圈变红；没练过的交给空环样式。 */
export function ringStyle(word: RingWord): string {
  if (!word.scorePracticed) return ''
  if (isWordDue(word)) return 'background-color: var(--appx-danger, #a34a3a)'
  return `background-image: conic-gradient(var(--appx-success, #4f7a4a) ${word.battery ?? 100}%, var(--appx-line, #f0eee9) 0)`
}

/** 圆环中间的数字：当前有效电量；没练过返回 null（页面显示「—」）。 */
export function batteryValue(word: RingWord): number | null {
  if (!word.scorePracticed) return null
  return word.battery ?? 0
}

/** 峰值分解（不随时间掉）：认读占 9 成、拼写占 1 成合成词级峰值。 */
export function scoreFormula(word: RingWord): string {
  if (!word.scorePracticed) return '还没练过'
  const recognize = word.recognizeScore ?? 0
  const write = word.writeScore ?? 0
  const suffix = write > 0 ? '' : '（拼写还没练对）'
  return `认读 ${recognize} · 拼写 ${write}${suffix}`
}
