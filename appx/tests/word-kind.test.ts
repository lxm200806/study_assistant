import { describe, expect, it } from 'vitest'
import { countLabel, isPhraseWord } from '@/utils/wordKind'

describe('appx word kind', () => {
  it('classifies whitespace-separated entries as phrases', () => {
    expect(isPhraseWord('a lot of')).toBe(true)
    expect(isPhraseWord(' apple ')).toBe(false)
    expect(isPhraseWord('T-shirt')).toBe(false)
  })

  it('formats word and phrase counts separately', () => {
    expect(countLabel({ wordCount: 370, singleWordCount: 322, phraseCount: 48 })).toBe(
      '322 词 · 48 短语'
    )
    expect(countLabel({ wordCount: 107 })).toBe('107 词')
    expect(countLabel({ wordCount: 100, phraseCount: 20 })).toBe('80 词 · 20 短语')
  })
})
