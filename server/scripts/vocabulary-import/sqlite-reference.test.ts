import { describe, expect, it } from 'vitest'
import {
  buildSenseFromSqlite,
  canonicalReferenceWord,
  cleanDefinition,
  compareOurUnitsWithReference,
  extractReferenceUnits,
  formatSqlitePhonetic,
  meaningsEquivalent,
  parseTranslationEntries,
  pickHeteronymSenseKey,
  rebuildUnitsFromReference,
  splitReferenceWord,
  wordKey,
  type HeteronymRegistry
} from './sqlite-reference'

const HETERONYMS: HeteronymRegistry = {
  'may#month': { word: 'may', senseKey: 'month', meaning: '五月', wordClass: 'month' },
  'march#month': { word: 'march', senseKey: 'month', meaning: '三月', wordClass: 'month' },
  'fly#insect': { word: 'fly', senseKey: 'insect', meaning: '苍蝇' },
  'china#country': { word: 'china', senseKey: 'country', meaning: '中国', wordClass: 'country' }
}

describe('sqlite reference word normalization', () => {
  it('normalizes hyphen/space, (s), ellipsis and trailing dot', () => {
    expect(wordKey('t-shirt')).toBe(wordKey('t shirt'))
    expect(canonicalReferenceWord('noodle(s)')).toBe('noodle')
    expect(canonicalReferenceWord('have ... class')).toBe('have class')
    expect(canonicalReferenceWord('school begins.')).toBe('school begins')
    expect(canonicalReferenceWord('a.m.')).toBe('a.m.')
    expect(canonicalReferenceWord('p.m.')).toBe('p.m.')
    expect(wordKey('China#country')).toBe('china')
    expect(wordKey("I'm")).toBe("i'm")
  })

  it('drops non-headword month descriptions from reference units', () => {
    const units = extractReferenceUnits([
      {
        title: 'Unit 1',
        list: [
          { w: 'January', def: 'n. 一月' },
          { w: 'the first month of the year', def: '一年里的第一个月' }
        ]
      },
      { title: 'A', list: [{ w: 'apple', def: 'n. 苹果' }] }
    ])
    expect(units).toHaveLength(1)
    expect(units[0].title).toBe('Unit 1')
    expect(units[0].words.map(word => word.raw)).toEqual(['January'])
  })

  it('falls back to A-Z letter units when a book has no Unit N units', () => {
    const units = extractReferenceUnits([
      { title: 'A', list: [{ w: 'apple', def: 'n. 苹果' }] },
      { title: 'B', list: [{ w: 'book', def: 'n. 书' }] }
    ])
    expect(units.map(unit => unit.title)).toEqual(['A', 'B'])
    expect(units[1].words.map(word => word.raw)).toEqual(['book'])
  })

  it('accepts themed Unit titles and keeps leading intro units', () => {
    const units = extractReferenceUnits([
      { title: 'Say Hello', list: [{ w: 'hello', def: 'int. 你好' }] },
      { title: 'Unit1', list: [{ w: 'book', def: 'n. 书' }] },
      { title: 'Unit 2 All about us', list: [{ w: 'family', def: 'n. 家庭' }] },
      { title: 'Collocations', list: [{ w: 'take part', def: '参加' }] }
    ])
    expect(units.map(unit => unit.title)).toEqual(['Say Hello', 'Unit 1', 'Unit 2 All about us'])
    expect(units.map(unit => unit.words.map(word => word.raw))).toEqual([
      ['hello'],
      ['book'],
      ['family']
    ])
  })

  it('expands slash shorthand into individual words', () => {
    expect(splitReferenceWord('turn right/left')).toEqual(['turn right', 'turn left'])
    expect(splitReferenceWord('on the right/left')).toEqual(['on the right', 'on the left'])
    expect(splitReferenceWord('by bike/bus')).toEqual(['by bike', 'by bus'])
    expect(splitReferenceWord('noodle(s)')).toEqual(['noodle'])
    expect(splitReferenceWord('healthy food')).toEqual(['healthy food'])
  })

  it('strips POS prefixes from definitions', () => {
    expect(cleanDefinition('n. 名字')).toBe('名字')
    expect(cleanDefinition('n.&adj. 橙红色;橙红色的')).toBe('橙红色；橙红色的')
    expect(cleanDefinition('adj. & pron. 每个；各自')).toBe('每个；各自')
    expect(cleanDefinition('phrase. 快点')).toBe('快点')
    expect(cleanDefinition('喂;你好')).toBe('喂；你好')
    expect(cleanDefinition('abbr. 午前；上午')).toBe('午前；上午')
    expect(cleanDefinition('November')).toBe('November')
  })

  it('compares meanings without order or separator noise', () => {
    expect(meaningsEquivalent('友好的；令人愉快的', 'adj. 令人愉快的;友好的')).toBe(true)
    expect(meaningsEquivalent('演员（尤指男演员）', 'n. 演员')).toBe(true)
    expect(meaningsEquivalent('的比较级)更年轻的', '更年轻的')).toBe(false)
    expect(meaningsEquivalent('', '名字')).toBe(false)
  })

  it('picks heteronym senses from textbook definitions', () => {
    expect(pickHeteronymSenseKey('may', 'May', 'n. 五月', HETERONYMS)).toBe('month')
    expect(pickHeteronymSenseKey('march', 'March', 'n.三月', HETERONYMS)).toBe('month')
    expect(pickHeteronymSenseKey('china', 'China', 'n. 中国', HETERONYMS)).toBe('country')
    expect(pickHeteronymSenseKey('fly', 'fly', 'n. 苍蝇', HETERONYMS)).toBe('insect')
    expect(pickHeteronymSenseKey('fly', 'fly', 'v. 飞', HETERONYMS)).toBe('')
    expect(pickHeteronymSenseKey('may', 'may', 'auxv. 可以', HETERONYMS)).toBe('')
  })

  it('formats SQLite phonetics and builds senses', () => {
    expect(formatSqlitePhonetic('ˈkʌlər ')).toBe('/ˈkʌlər/')
    expect(formatSqlitePhonetic('/ˈkʌlə(r)/')).toBe('/ˈkʌlə(r)/')
    expect(formatSqlitePhonetic('')).toBe('')
    expect(formatSqlitePhonetic("['baɪ baɪkbʌs]")).toBe('')

    const entries = parseTranslationEntries('["n. 颜色","v. 着色"]')
    expect(entries).toEqual([
      { pos: 'n', zh: '颜色' },
      { pos: 'v', zh: '着色' }
    ])

    const sense = buildSenseFromSqlite(
      {
        word: 'colour',
        uk: 'ˈkʌlə(r)',
        us: 'ˈkʌlər',
        new_tran: '["n. 颜色","v. 着色"]',
        y_sentences:
          '[{"sentence":"I like the <b>colour</b> of this dress.","meaning":"我喜欢这件连衣裙的颜色。"}]'
      },
      ''
    )
    expect(sense).not.toBeNull()
    expect(sense?.meanings[0].meaning.zh).toBe('颜色')
    expect(sense?.meanings[0].sentences[0]).toEqual({
      en: 'I like the colour of this dress.',
      zh: '我喜欢这件连衣裙的颜色。',
      role: 'basic'
    })
    expect(sense?.phonetic).toEqual({ uk: '/ˈkʌlə(r)/', us: '/ˈkʌlər/' })
    expect(sense?.status).toBe('pending')
    expect(sense?.origin).toBe('zhiyuwords-sqlite')
  })
})

describe('sqlite reference unit diff and rebuild', () => {
  const refUnits = [
    {
      title: 'Unit 1',
      words: [
        { raw: 'name', def: 'n. 名字' },
        { raw: 'nice', def: 'adj. 友好的' },
        { raw: 'May', def: 'n. 五月' }
      ]
    },
    {
      title: 'Unit 2',
      words: [
        { raw: 'go', def: 'v. 去' },
        { raw: 'turn right/left', def: '' }
      ]
    }
  ]

  it('reports missing, moved, extra and order differences per unit', () => {
    const ourUnits = [
      { id: 'u1', title: 'Unit 1', words: ['name', 'go', 'extra junk'] },
      { id: 'u2', title: 'Unit 2', words: ['may#month'] }
    ]
    const diff = compareOurUnitsWithReference(ourUnits, refUnits)
    const unit1 = diff.units[0]
    expect(unit1.missing).toEqual(['nice'])
    expect(unit1.movedIn).toEqual(['may'])
    expect(unit1.movedOut).toEqual(['go'])
    expect(unit1.extra).toEqual(['extra junk'])
    expect(diff.units[1].movedIn).toEqual(['go'])
    expect(diff.units[1].missing).toEqual(['turn right', 'turn left'])
    expect(diff.extras).toEqual(['extra junk'])
    expect(diff.match).toBe(false)
  })

  it('rebuilds units in reference order preserving refs and heteronyms', () => {
    const ourUnits = [
      {
        id: 'u1',
        title: 'Unit 1 Making friends',
        words: ['name', 'go', 'may#month', 'junk', 'nice']
      },
      { id: 'u2', title: 'Unit 2', words: ['turn left', 'turn right'] }
    ]
    const result = rebuildUnitsFromReference(ourUnits, refUnits, HETERONYMS)
    expect(result.units[0].id).toBe('u1')
    expect(result.units[0].title).toBe('Unit 1 Making friends')
    expect(result.units[0].words).toEqual(['name', 'nice', 'may#month'])
    expect(result.units[1].words).toEqual(['go', 'turn right', 'turn left'])
    expect(result.units).toHaveLength(2)
    expect(result.added).toEqual([])
    expect(result.dropped).toEqual(['junk'])
    expect(compareOurUnitsWithReference(result.units, refUnits).match).toBe(true)
  })

  it('adds missing words, picks heteronyms and can keep extras', () => {
    const result = rebuildUnitsFromReference(
      [{ id: 'u1', title: 'Unit 1', words: ['name', 'keep me'] }],
      refUnits,
      HETERONYMS,
      { keepExtras: true }
    )
    expect(result.units[0].words).toEqual([
      'name',
      'nice',
      'may#month',
      'keep me'
    ])
    expect(result.added).toEqual(['nice', 'may#month', 'go', 'turn right', 'turn left'])
    expect(result.dropped).toEqual([])
  })

  it('drops empty trailing units absent from the reference', () => {
    const ourUnits = [
      { id: 'u1', title: 'Unit 1', words: ['name', 'nice', 'may#month'] },
      { id: 'u2', title: 'Unit 2', words: ['go', 'turn left', 'turn right'] },
      { id: 'u4', title: 'General Revision 1', words: [] }
    ]
    const result = rebuildUnitsFromReference(ourUnits, refUnits, HETERONYMS)
    expect(result.units).toHaveLength(2)
    expect(result.units.map(unit => unit.id)).toEqual(['u1', 'u2'])
  })

  it('treats words repeated in several reference units as in place', () => {
    const repeated = [
      { title: 'Unit 1', words: [{ raw: 'orange', def: '橙子' }, { raw: 'apple', def: '苹果' }] },
      { title: 'Unit 2', words: [{ raw: 'orange', def: '橙子' }, { raw: 'green', def: '绿色' }] }
    ]
    const ours = [
      { id: 'u1', title: 'Unit 1', words: ['orange', 'apple'] },
      { id: 'u2', title: 'Unit 2', words: ['orange', 'green'] }
    ]
    const diff = compareOurUnitsWithReference(ours, repeated)
    expect(diff.match).toBe(true)
    expect(diff.units[1].movedOut).toEqual([])
  })
})
