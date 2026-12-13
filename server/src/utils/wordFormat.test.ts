import { describe, expect, it } from 'vitest'
import { pickRotatedItem, formatBookWord } from '../utils/wordFormat'

describe('example rotation', () => {
  it('picks a stable example for the same seed', () => {
    const items = ['Birds fly over the school.', 'A fly sits on the window.']
    expect(pickRotatedItem(items, 'id:2026-09-14')).toBe(pickRotatedItem(items, 'id:2026-09-14'))
  })

  it('prefers the book meaning override over the canonical book meaning', () => {
    const formatted = formatBookWord({
      meaning: '能够',
      word: {
        id: '1',
        word: 'able',
        meaning: '有能力的',
        bookMeaning: '能干的',
        phonetic: '/ˈeɪbl/',
        englishMeaning: 'having the skill to do something',
        exampleItems: [{ en: 'She is able to ride a bike.', role: 'basic' }],
        exampleSentence: 'Students study the word able in this book.'
      }
    })
    expect(formatted.meaning).toBe('能够')
    expect(formatted.englishMeaning).toBe('having the skill to do something')
    expect(formatted.phonetic).toBe('/ˈeɪbl/')
    expect(formatted.example).toBe('She is able to ride a bike.')
  })

  it('exposes British and American phonetics', () => {
    const formatted = formatBookWord({
      word: {
        id: '3',
        word: 'no',
        meaning: '不',
        phonetic: '/nəʊ/',
        phoneticUk: '/nəʊ/',
        phoneticUs: '/noʊ/'
      }
    })
    expect(formatted.phonetic).toBe('/nəʊ/')
    expect(formatted.phoneticUk).toBe('/nəʊ/')
    expect(formatted.phoneticUs).toBe('/noʊ/')
  })

  it('uses the book example override in catalog mode', () => {
    const formatted = formatBookWord({
      exampleItems: [
        { en: 'Birds fly over the school.', role: 'basic' },
        { en: 'A fly sits on the window.', role: 'exam' }
      ],
      word: {
        id: '1',
        word: 'fly',
        meaning: '飞',
        phonetic: '/flaɪ/',
        englishMeaning: 'to move through the air',
        exampleSentence: 'We use the word fly in class.'
      }
    })
    expect(formatted.example).toBe('Birds fly over the school.')
    expect(formatted.examples).toHaveLength(2)
  })

  it('drops placeholder book lines when a real word example exists', () => {
    const formatted = formatBookWord({
      word: {
        id: '2',
        word: 'across',
        meaning: '穿过',
        phonetic: '/əˈkrɒs/',
        exampleItems: [{ en: 'Students study the word across in this book.', role: 'basic' }],
        exampleSentence: 'We walk across the old bridge.'
      }
    })
    expect(formatted.example).toBe('We walk across the old bridge.')
    expect(formatted.examples).toEqual(['We walk across the old bridge.'])
  })
})
