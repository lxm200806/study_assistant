import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  identitySenseKey,
  loadHeteronyms,
  lookupHeteronymSense,
  splitWordRef
} from './heteronyms'
import { vocabularyContentId } from '../../utils/content-id'

const DATA_DIR = path.join(__dirname, '../../../data/vocabulary')
const BOOKS_DIR = path.join(DATA_DIR, 'books')
const UNITS_DIR = path.join(DATA_DIR, 'units')
const SENSES_FILE = path.join(__dirname, '../../../data/sources/senses/t.json')

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december'
]
const MONTH_HOMOGRAPHS = ['may', 'march', 'august']
const PHRASE_WORD = /^the .+ month of the year$/i

interface BookWord {
  word: string
  senseKey?: string
  meaning?: string
}

function loadBook(code: string): { words: BookWord[] } {
  return JSON.parse(fs.readFileSync(path.join(BOOKS_DIR, `${code}.json`), 'utf8'))
}

function monthEntries(book: { words: BookWord[] }, month: string): BookWord[] {
  return book.words.filter(word => word.word.toLowerCase() === month)
}

describe('heteronym registry', () => {
  it('defines the month senses for may/march/august', () => {
    for (const word of MONTH_HOMOGRAPHS) {
      const sense = lookupHeteronymSense(word, 'month')
      expect(sense, `${word}#month`).toBeTruthy()
      expect(sense?.meaning).toMatch(/月/)
      expect(sense?.englishMeaning).toMatch(/month of the year/i)
      expect(sense?.phonetic).toBeTruthy()
      expect(sense?.displayCase).toBe('title')
      expect(sense?.wordClass).toBe('month')
      expect(sense?.examples.length).toBeGreaterThan(0)
    }
    expect(loadHeteronyms().size).toBeGreaterThanOrEqual(3)
  })

  it('registers the strong KEW homograph senses', () => {
    for (const key of [
      'fly#insect',
      'tear#v',
      'watch#n',
      'iron#appliance',
      'major#adj',
      'resolution#decision',
      'sense#perception'
    ]) {
      expect(loadHeteronyms().has(key), key).toBe(true)
    }
  })

  it('only registered senses become identities', () => {
    expect(identitySenseKey('may', 'month')).toBe('month')
    expect(identitySenseKey('fly', 'insect')).toBe('insect')
    expect(identitySenseKey('fly', 'v')).toBe('')
    expect(identitySenseKey('watch', 'v')).toBe('')
    expect(identitySenseKey('may', '')).toBe('')
  })

  it('keeps default and month content ids separate', () => {
    expect(vocabularyContentId('may')).toBe(vocabularyContentId('may', ''))
    expect(vocabularyContentId('may', 'month')).not.toBe(vocabularyContentId('may'))
    expect(vocabularyContentId('may', 'month')).toBe(vocabularyContentId('may', 'month'))
  })

  it('parses word#senseKey refs', () => {
    expect(splitWordRef('may#month')).toEqual({ word: 'may', senseKey: 'month' })
    expect(splitWordRef('May')).toEqual({ word: 'may', senseKey: '' })
  })
})

describe('month content coverage', () => {
  it('keeps phrase definitions out of units and books', () => {
    const unitFiles = fs.readdirSync(UNITS_DIR).filter(name => name.endsWith('.json'))
    for (const file of unitFiles) {
      const book = JSON.parse(fs.readFileSync(path.join(UNITS_DIR, file), 'utf8'))
      const words = (book.units || []).flatMap((unit: { words?: string[] }) => unit.words || [])
      expect(words.some(word => PHRASE_WORD.test(String(word).trim())), file).toBe(false)
    }
    const bookFiles = fs.readdirSync(BOOKS_DIR).filter(name => name.endsWith('.json'))
    for (const file of bookFiles) {
      const book = JSON.parse(fs.readFileSync(path.join(BOOKS_DIR, file), 'utf8'))
      expect((book.words || []).some((word: BookWord) => PHRASE_WORD.test(word.word)), file).toBe(false)
    }
  })

  it('covers all 12 months in the main month-teaching books', () => {
    const monthBooks = [
      'jt-g6a',
      'pep-g5b-legacy',
      'zhiyu-a1',
      'mse-ket',
      'mse-pet',
      'zhongkao',
      'gaokao',
      'cet4'
    ]
    for (const code of monthBooks) {
      const book = loadBook(code)
      for (const month of MONTHS) {
        const entries = monthEntries(book, month)
        if (MONTH_HOMOGRAPHS.includes(month)) {
          expect(
            entries.some(word => word.senseKey === 'month'),
            `${code}: ${month}#month`
          ).toBe(true)
        } else {
          expect(entries.length, `${code}: ${month}`).toBeGreaterThan(0)
        }
      }
    }
  })

  it('keeps default senses for homographs where both senses are taught', () => {
    for (const code of ['mse-ket', 'mse-pet', 'zhongkao', 'gaokao', 'cet4']) {
      const book = loadBook(code)
      for (const word of MONTH_HOMOGRAPHS) {
        const entries = book.words.filter(item => item.word.toLowerCase() === word)
        expect(entries.some(item => !item.senseKey), `${code}: ${word} default`).toBe(true)
        expect(entries.some(item => item.senseKey === 'month'), `${code}: ${word} month`).toBe(true)
      }
    }
  })

  it('leaves later CEFR levels on the default homograph sense', () => {
    const checks: Array<[string, string]> = [
      ['zhiyu-a2', 'may'],
      ['zhiyu-b1', 'march'],
      ['zhiyu-c1', 'august']
    ]
    for (const [code, word] of checks) {
      const book = loadBook(code)
      const entries = book.words.filter(item => item.word.toLowerCase() === word)
      expect(entries.some(item => !item.senseKey), `${code}: ${word}`).toBe(true)
      expect(entries.some(item => item.senseKey === 'month'), `${code}: ${word} month`).toBe(false)
    }
  })

  it('resolves every non-default book identity ref through the heteronym registry', () => {
    const errors: string[] = []
    const bookFiles = fs.readdirSync(BOOKS_DIR).filter(name => name.endsWith('.json'))
    for (const file of bookFiles) {
      const book = loadBook(file.replace(/\.json$/, ''))
      for (const word of book.words || []) {
        // 旧 KEW senseKey 只是选义提示，identitySenseKey 会归入默认义项；
        // 真正拆身份的 ref 必须能在注册表里找到。
        const identity = identitySenseKey(word.word, word.senseKey)
        if (!identity) continue
        if (!lookupHeteronymSense(word.word, identity)) {
          errors.push(`${file}: ${word.word}#${identity}`)
        }
      }
    }
    expect(errors).toEqual([])
  })

  it('teaches China as a country where the book gloss says 中国', () => {
    for (const code of ['pep-g3b-2025', 'jt-g4a-2025']) {
      const entries = loadBook(code).words.filter(word => word.word.toLowerCase() === 'china')
      expect(entries.some(word => word.senseKey === 'country'), code).toBe(true)
      expect(entries.some(word => !word.senseKey), code).toBe(false)
    }
  })

  it('resolves every non-default unit ref through the heteronym registry', () => {
    const errors: string[] = []
    const unitFiles = fs.readdirSync(UNITS_DIR).filter(name => name.endsWith('.json'))
    for (const file of unitFiles) {
      const book = JSON.parse(fs.readFileSync(path.join(UNITS_DIR, file), 'utf8'))
      for (const unit of book.units || []) {
        for (const raw of unit.words || []) {
          const ref = splitWordRef(String(raw))
          if (!ref.senseKey) continue
          if (!lookupHeteronymSense(ref.word, ref.senseKey)) {
            errors.push(`${file} ${unit.id}: ${raw}`)
          }
        }
      }
    }
    expect(errors).toEqual([])
  })

  it('removes phrase headwords from global senses', () => {
    const senses = JSON.parse(fs.readFileSync(SENSES_FILE, 'utf8')) as Record<string, unknown>
    expect(Object.keys(senses).some(key => PHRASE_WORD.test(key))).toBe(false)
  })
})
