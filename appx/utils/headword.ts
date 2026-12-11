import type { Vocabulary } from '@/types/learning'

/**
 * 词头展示：服务端按 proper-nouns / heteronyms 注册表算好 display
 * （May、Monday、YouTube 等），前端只负责回退，不再硬编码月份。
 */
export function displayHeadword(word: Pick<Vocabulary, 'word' | 'display'>): string {
  const display = word.display?.trim()
  return display && display.length > 0 ? display : word.word || ''
}
