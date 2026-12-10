import type { Vocabulary } from '@/types/learning'

/** 月份等专有名词义项用首字母大写展示；身份仍以 senseKey 为准。 */
export function displayHeadword(word: Pick<Vocabulary, 'word' | 'senseKey'>): string {
  const base = word.word || ''
  if (word.senseKey === 'month' && base.length > 0) {
    return base.charAt(0).toUpperCase() + base.slice(1)
  }
  return base
}
