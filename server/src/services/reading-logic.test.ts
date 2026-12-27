import { describe, expect, it } from 'vitest'
import { countWords, coverageOf, inflectionBase, lemmaOf, readingLevel, stripContraction, tokenize, type Lexicon } from './reading-logic'

const lexicon: Lexicon = {
  positions: new Map(['i', 'the', 'dog', 'run', 'be', 'like', 'study', 'happy', 'do', 'not', 'box', 'big'].map((w, i) => [w, i])),
  forms: new Map([['was', 'be'], ['ran', 'run']]),
  names: new Set(['tom'])
}

describe('reading logic', () => {
  it('splits words and marks sentence starts', () => {
    expect(tokenize('Tom ran. I don’t like 3 dogs!')).toEqual([
      { text: 'Tom', sentenceStart: true },
      { text: 'ran', sentenceStart: false },
      { text: 'I', sentenceStart: true },
      { text: "don't", sentenceStart: false },
      { text: 'like', sentenceStart: false },
      { text: 'dogs', sentenceStart: false }
    ])
  })

  it('strips contractions', () => {
    expect(['don\'t', 'can\'t', 'won\'t', 'it\'s', 'we\'ll'].map(stripContraction)).toEqual(['do', 'can', 'will', 'it', 'we'])
  })

  it('finds the base word', () => {
    const lemma = (word: string) => lemmaOf(word, lexicon)
    expect(['dogs', 'was', 'ran', 'running', 'studies', 'liked', 'boxes', 'bigger', 'biggest'].map(lemma)).toEqual([
      'dog', 'be', 'run', 'run', 'study', 'like', 'box', 'big', 'big'
    ])
    expect(lemma('quixotic')).toBeNull()
  })

  it('maps adverbs outside the pool to their adjective', () => {
    const own = { ...lexicon, positions: new Map(['remarkable', 'happy', 'slow', 'only', 'on'].map((w, i) => [w, i])) }
    expect(['remarkably', 'happily', 'slowly', 'only'].map(word => lemmaOf(word, own))).toEqual(['remarkable', 'happy', 'slow', 'only'])
  })

  it('keeps the easier base of headwords that look inflected', () => {
    const words = new Map(['set', 'setting', 'red', 'r', 'corn', 'corner'].map((w, i) => [w, i]))
    const own = { ...lexicon, positions: words }
    expect(inflectionBase('setting', own)).toBe('set')
    expect(['red', 'corner'].map(word => inflectionBase(word, own))).toEqual([null, null])
    expect(countWords(tokenize('a setting'), own).find(item => item.lemma === 'setting')?.base).toBe('set')
  })

  it('skips names and merges forms', () => {
    const words = countWords(tokenize('Tom likes dogs. The dog ran with Luna. Luna was happy.'), lexicon)
    const byLemma = Object.fromEntries(words.map(w => [w.lemma, w]))
    expect(byLemma.tom).toBeUndefined()
    expect(byLemma.luna).toBeUndefined()
    expect(byLemma.dog.count).toBe(2)
    expect(byLemma.with).toMatchObject({ inPool: false, count: 1 })
  })

  it('computes coverage and level', () => {
    const words = [
      { lemma: 'a', inPool: true, count: 3 },
      { lemma: 'b', inPool: true, count: 1 }
    ]
    expect(coverageOf(words, w => (w.lemma === 'a' ? 1 : 0))).toEqual({ tokens: 4, coverage: 75 })
    expect(coverageOf([], () => 1)).toEqual({ tokens: 0, coverage: 0 })
    expect([99, 96, 92, 50].map(readingLevel)).toEqual(['easy', 'comfortable', 'supported', 'hard'])
  })
})
