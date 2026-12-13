import { describe, expect, it, vi, afterEach } from 'vitest'
import { collectBookWordEntries, hydrateBookWord } from './book-entries'
import type { GlobalSense } from './senses'

const appleSense: GlobalSense = {
  meanings: [
    {
      pos: 'n.',
      meaning: { zh: '苹果', en: 'a fruit' },
      sentences: [{ en: 'I eat an apple.', zh: '我吃一个苹果。', role: 'basic' }]
    }
  ],
  phonetic: { g: '/ˈæpl/' },
  topic: 'daily',
  level: 'A1',
  status: 'llm',
  origin: 'test'
}

const pairSense: GlobalSense = {
  meanings: [
    {
      pos: 'adv.',
      meaning: { zh: '不', en: 'used to give a negative answer' },
      sentences: [{ en: 'No, I am not hungry.', zh: '不，我不饿。', role: 'basic' }]
    }
  ],
  phonetic: { uk: '/nəʊ/', us: '/noʊ/' },
  topic: 'daily',
  level: 'A1',
  status: 'llm',
  origin: 'test'
}

vi.mock('./senses', async importOriginal => {
  const actual = await importOriginal<typeof import('./senses')>()
  return {
    ...actual,
    lookupSense: (word: string) => {
      const key = word.trim().toLowerCase()
      if (key === 'apple') return appleSense
      if (key === 'zzno') return pairSense
      return undefined
    }
  }
})

describe('collectBookWordEntries', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('splits identity only for registry heteronym senses', () => {
    const rows = collectBookWordEntries([
      {
        word: 'may',
        meaning: '可能，也许',
        englishMeaning: 'used to say something is possible',
        exampleSentence: 'It may rain today.'
      },
      {
        word: 'may',
        senseKey: 'month',
        meaning: '五月',
        exampleSentence: 'We will go on a trip in May.'
      }
    ])

    expect(rows).toHaveLength(2)
    const everyday = rows.find(row => row.senseKey === '')!
    const month = rows.find(row => row.senseKey === 'month')!
    expect(everyday.word).toBe('may')
    expect(everyday.meaning).toBe('可能，也许')
    expect(everyday.display).toBe('')
    expect(month.meaning).toBe('五月')
    expect(month.senseLabel).toBe('月份')
    expect(month.display).toBe('May')
    expect(month.wordClass).toBe('month')
    expect(month.examples).toContain('We will go on a trip in May.')
  })

  it('keeps legacy senseKeys as gloss hints without splitting identity', () => {
    // 用总表里不存在的拼写，避免 hydrate 掺进真实 senses
    const rows = collectBookWordEntries([
      {
        word: 'zzflyx',
        meaning: '飞',
        phonetic: '/flaɪ/',
        englishMeaning: 'to move through the air',
        exampleSentence: 'Birds zzflyx over the school.',
        senseKey: 'v'
      },
      {
        word: 'Zzflyx',
        meaning: '苍蝇',
        phonetic: '/flaɪ/',
        englishMeaning: 'a small insect',
        exampleSentence: 'A zzflyx sits on the window.',
        senseKey: 'insect'
      }
    ])

    expect(rows).toHaveLength(1)
    expect(rows[0].word).toBe('zzflyx')
    expect(rows[0].senseKey).toBe('')
    expect(rows[0].meaning).toBe('飞；苍蝇')
    expect(rows[0].examples).toEqual([
      'Birds zzflyx over the school.',
      'A zzflyx sits on the window.'
    ])
  })

  it('resolves proper-noun display for default senses', () => {
    const rows = collectBookWordEntries([{ word: 'monday' }])
    expect(rows[0].display).toBe('Monday')
    expect(rows[0].wordClass).toBe('weekday')
  })

  it('resolves country China without changing porcelain china', () => {
    const country = collectBookWordEntries([{ word: 'china', senseKey: 'country' }])
    expect(country[0].display).toBe('China')
    expect(country[0].wordClass).toBe('country')

    const porcelain = collectBookWordEntries([{ word: 'china' }])
    expect(porcelain[0].display).toBe('')
    expect(porcelain[0].wordClass).toBe('')
  })

  it('carries UK/US phonetics from the lexicon into book entries', () => {
    const rows = collectBookWordEntries([{ word: 'zzno' }])
    expect(rows[0].phonetic).toBe('/nəʊ/')
    expect(rows[0].phoneticUk).toBe('/nəʊ/')
    expect(rows[0].phoneticUs).toBe('/noʊ/')
  })

  it('keeps different spellings apart', () => {
    const rows = collectBookWordEntries([
      {
        word: 'zzablex',
        meaning: '能够',
        phonetic: '/ˈeɪbl/',
        englishMeaning: 'having skill',
        exampleSentence: 'She is zzablex to ride.'
      },
      {
        word: 'zzaboutx',
        meaning: '关于',
        phonetic: '/əˈbaʊt/',
        englishMeaning: 'on the subject of',
        exampleSentence: 'Talk zzaboutx it.'
      }
    ])
    expect(rows.map(item => item.word)).toEqual(['zzablex', 'zzaboutx'])
  })

  it('hydrates slim book rows from global senses', () => {
    const hydrated = hydrateBookWord({
      word: 'apple',
      tags: ['kew-unit:u1'],
      senseKey: 'n'
    })
    expect(hydrated.meaning).toBe('苹果')
    expect(hydrated.englishMeaning).toBe('a fruit')
    expect(hydrated.phonetic).toBe('/ˈæpl/')
    expect(hydrated.exampleSentence).toBe('I eat an apple.')
    expect(hydrated.topic).toBe('daily')

    const rows = collectBookWordEntries([{ word: 'apple', tags: ['kew-unit:u1'] }])
    expect(rows[0].meaning).toBe('苹果')
    expect(rows[0].examples[0]).toBe('I eat an apple.')
    expect(rows[0].exampleItems[0]).toMatchObject({
      en: 'I eat an apple.',
      zh: '我吃一个苹果。',
      role: 'basic'
    })
  })

  it('keeps Chinese translations from structured book examples', () => {
    const rows = collectBookWordEntries([
      {
        word: 'zzpairx',
        meaning: '一对',
        phonetic: '/peə/',
        englishMeaning: 'two things together',
        examples: [{ en: 'A zzpairx of shoes.', zh: '一双鞋。', role: 'basic' }]
      }
    ])
    expect(rows[0].exampleItems[0]).toMatchObject({ en: 'A zzpairx of shoes.', zh: '一双鞋。' })
  })
})
