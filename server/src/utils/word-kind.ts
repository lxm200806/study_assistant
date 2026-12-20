import type { EntryKind } from '../data/vocabulary/types'

/**
 * 词条类型判断：只按拼写区分单词与短语，不改动学习内容。
 * 含空白（如 "a lot of"、"at five past two"）视为短语；连字符/缩写点仍算单词。
 */
export function isPhraseWord(word: string | null | undefined): boolean {
  return /\s/.test(String(word ?? '').trim())
}

export function entryKindOf(word: string | null | undefined): EntryKind {
  return isPhraseWord(word) ? 'phrase' : 'word'
}

export interface WordKindCounts {
  singleWordCount: number
  phraseCount: number
}

export function countWordKinds(words: Iterable<string | null | undefined>): WordKindCounts {
  let singleWordCount = 0
  let phraseCount = 0
  for (const raw of words) {
    const word = String(raw ?? '').trim()
    if (!word) continue
    if (isPhraseWord(word)) phraseCount += 1
    else singleWordCount += 1
  }
  return { singleWordCount, phraseCount }
}
