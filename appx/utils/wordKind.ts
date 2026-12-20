export interface CountableBook {
  /** 总条目数（单词 + 短语）。 */
  wordCount: number
  singleWordCount?: number
  phraseCount?: number
}

/** 含空白（如 "a lot of"）的条目视为短语；连字符 / 缩写点仍是单词。 */
export function isPhraseWord(word: string | null | undefined): boolean {
  return /\s/.test(String(word ?? '').trim())
}

export function countLabel(book: CountableBook): string {
  const phraseCount = book.phraseCount ?? 0
  const singleWordCount =
    book.singleWordCount != null
      ? book.singleWordCount
      : Math.max(0, book.wordCount - phraseCount)
  return phraseCount > 0
    ? `${singleWordCount} 词 · ${phraseCount} 短语`
    : `${singleWordCount} 词`
}
