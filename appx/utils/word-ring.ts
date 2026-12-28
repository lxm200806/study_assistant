import type { MapWordEntry } from '@/types/map'

type RingWord = Pick<MapWordEntry, 'scorePracticed' | 'score' | 'recognizeScore' | 'writeScore' | 'dueInDays' | 'charge'>

export function isWordDue(word: RingWord): boolean {
  return !!word.scorePracticed && word.dueInDays != null && word.dueInDays <= 0
}

/** 圆环是电量：按剩余比例填色，该复习时整圈变红；没练过的交给空环样式。 */
export function ringStyle(word: RingWord): string {
  if (!word.scorePracticed) return ''
  if (isWordDue(word)) return 'background-color: var(--appx-danger, #a34a3a)'
  return `background-image: conic-gradient(var(--appx-success, #4f7a4a) ${word.charge ?? 100}%, var(--appx-line, #f0eee9) 0)`
}

/** 总分 = 认读分 + 拼写加分。 */
export function scoreFormula(word: RingWord): string {
  if (!word.scorePracticed) return '还没练过'
  const score = word.score ?? 0
  const recognize = word.recognizeScore ?? 0
  const text = `认读 ${recognize} + 拼写 ${Math.max(0, score - recognize)} = ${score}`
  return (word.writeScore ?? 0) > 0 ? text : `${text}（拼写还没练对）`
}
