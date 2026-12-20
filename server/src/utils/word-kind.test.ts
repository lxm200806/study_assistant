import { describe, expect, it } from 'vitest'
import { countWordKinds, isPhraseWord } from './word-kind'

describe('word kind classification', () => {
  it('treats whitespace-separated entries as phrases', () => {
    expect(isPhraseWord('a lot of')).toBe(true)
    expect(isPhraseWord('at five past two')).toBe(true)
    expect(isPhraseWord('  keep clean  ')).toBe(true)
  })

  it('keeps single words, hyphens and abbreviations as words', () => {
    expect(isPhraseWord('apple')).toBe(false)
    expect(isPhraseWord('T-shirt')).toBe(false)
    expect(isPhraseWord('p.m.')).toBe(false)
    expect(isPhraseWord('')).toBe(false)
  })

  it('counts words and phrases separately', () => {
    expect(countWordKinds(['apple', 'a lot of', 'T-shirt', 'be aimed at', '  ', null])).toEqual({
      singleWordCount: 2,
      phraseCount: 2
    })
  })
})
