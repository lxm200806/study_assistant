import { describe, expect, it } from 'vitest'
import type { BookWordEntry } from '../data/vocabulary/book-entries'
import {
  bookContentHash,
  buildWordWrite,
  pairKey,
  preferExample,
  preferTopic,
  type ExistingWord
} from './book-sync-logic'

function entry(overrides: Partial<BookWordEntry> = {}): BookWordEntry {
  return {
    word: 'may',
    kind: 'word',
    meaning: '五月',
    phonetic: '/meɪ/',
    phoneticUk: '',
    phoneticUs: '',
    englishMeaning: '',
    examples: ['Students study the word may.', 'May I come in?', 'It may rain today.'],
    exampleItems: [{ en: 'May I come in?', role: 'basic', zh: '我可以进来吗？' }],
    contentType: 'fiction',
    topic: 'daily',
    tags: ['t'],
    sortOrder: 0,
    senseKey: 'month',
    senseLabel: '月份',
    display: 'May',
    wordClass: 'month',
    ...overrides
  }
}

function existing(overrides: Partial<ExistingWord> = {}): ExistingWord {
  return {
    id: 'w1',
    word: 'may',
    senseKey: 'month',
    meaning: '五月',
    bookMeaning: '五月（月份）',
    exampleItems: [{ en: 'Old sentence.', role: 'basic' }],
    exampleSentence: 'Old sentence.',
    phonetic: '/meɪ/',
    phoneticUk: '/x/',
    phoneticUs: null,
    englishMeaning: '',
    imageUrl: null,
    contentType: 'fiction',
    topic: 'science',
    tags: ['old'],
    senseLabel: '月份',
    displayWord: 'May',
    wordClass: 'month',
    ...overrides
  }
}

describe('book sync logic', () => {
  it('prefers strong topics over weak ones', () => {
    expect(preferTopic('uncategorized', 'daily')).toBe('daily')
    expect(preferTopic('thinking', 'daily')).toBe('daily')
    expect(preferTopic('science', 'daily')).toBe('science')
    expect(preferTopic('', 'thinking')).toBe('thinking')
    expect(preferTopic(undefined, undefined)).toBe('uncategorized')
  })

  it('picks a real example and falls back through existing values', () => {
    expect(
      preferExample('may', 'Old.', ['Students study the word may.', '  Better one  ', 'Second'])
    ).toBe('Better one')
    expect(preferExample('may', 'Old real.', ['We use the word may in class.'])).toBe('Old real.')
    expect(
      preferExample('may', 'Students study the word may.', ['Students study the word may.', ''])
    ).toBe('Students study the word may.')
    expect(preferExample('may', 'Students study the word may.', [])).toBe(
      'Students study the word may.'
    )
    expect(preferExample('may', null, [])).toBe('')
  })

  it('builds a stable pair key', () => {
    expect(pairKey('May', 'month')).toBe('May\0month')
  })

  it('hashes book content ignoring derived kind and empty description', () => {
    const base = bookContentHash({ name: 'Book', level: 'KET' }, [entry()])
    expect(base).toBe(bookContentHash({ name: 'Book', description: '', level: 'KET' }, [entry()]))
    expect(base).toBe(
      bookContentHash({ name: 'Book', level: 'KET' }, [entry({ kind: 'phrase' })])
    )
    expect(base).not.toBe(
      bookContentHash({ name: 'Book', level: 'KET' }, [entry({ meaning: '可能' })])
    )
  })

  it('builds word write fields for a new word', () => {
    const { wordFields, meaningOverride, exampleOverride } = buildWordWrite(entry())
    expect(exampleOverride).toBeNull()
    expect(meaningOverride).toBeNull()
    expect(wordFields).toEqual({
      meaning: '五月',
      bookMeaning: '五月',
      exampleItems: [
        { en: 'May I come in?', role: 'basic', zh: '我可以进来吗？' },
        { en: 'It may rain today.', role: 'exam' }
      ],
      phonetic: '/meɪ/',
      phoneticUk: null,
      phoneticUs: null,
      englishMeaning: '',
      exampleSentence: 'May I come in?',
      imageUrl: null,
      contentType: 'fiction',
      topic: 'daily',
      tags: ['t'],
      senseKey: 'month',
      senseLabel: '月份',
      displayWord: 'May',
      wordClass: 'month'
    })
  })

  it('merges existing word fields and emits book overrides when they differ', () => {
    const result = buildWordWrite(entry(), existing())
    expect(result.wordFields).toMatchObject({
      bookMeaning: '五月（月份）',
      exampleItems: [{ en: 'Old sentence.', role: 'basic' }],
      phoneticUk: '/x/',
      topic: 'science',
      tags: ['old', 't'],
      exampleSentence: 'May I come in?'
    })
    expect(result.meaningOverride).toBe('五月')
    expect(result.exampleOverride).toEqual([
      { en: 'May I come in?', role: 'basic', zh: '我可以进来吗？' },
      { en: 'It may rain today.', role: 'exam' }
    ])

    const sameExamples = buildWordWrite(
      entry(),
      existing({
        bookMeaning: '五月',
        exampleItems: [
          { en: 'May I come in?', role: 'basic', zh: '我可以进来吗？' },
          { en: 'It may rain today.', role: 'exam' }
        ]
      })
    )
    expect(sameExamples.meaningOverride).toBeNull()
    expect(sameExamples.exampleOverride).toBeNull()
  })

  it('falls back to placeholder examples only when nothing real exists', () => {
    const result = buildWordWrite(
      entry({ examples: ['Students study the word may.'], exampleItems: [] }),
      existing({ exampleSentence: 'Students study the word may.' })
    )
    expect(result.wordFields.exampleSentence).toBe('Students study the word may.')
    // 已有词的 canonical 例句保留；词书级覆盖里保留占位例句
    expect(result.wordFields.exampleItems).toEqual([{ en: 'Old sentence.', role: 'basic' }])
    expect(result.exampleOverride).toEqual([
      { en: 'Students study the word may.', role: 'basic' }
    ])
  })
})
