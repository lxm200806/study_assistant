import { describe, expect, it } from 'vitest'
import {
  parseSyllablePhonetics,
  splitWordSyllables,
  syllableColor,
  syllableDisplayText,
  syllableHighlightClass
} from '../utils/syllables'

describe('syllable display helpers', () => {
  it('splits display headwords while keeping original casing', () => {
    expect(splitWordSyllables('Monday', 'Mon·day')).toEqual(['Mon', 'day'])
    expect(splitWordSyllables('Happy', 'ha·ppy')).toEqual(['Ha', 'ppy'])
    expect(splitWordSyllables('China', 'chi·na')).toEqual(['Chi', 'na'])
    expect(splitWordSyllables('banana', 'ba·na·na')).toEqual(['ba', 'na', 'na'])
    // 兼容旧的 `-` 分隔数据。
    expect(splitWordSyllables('Monday', 'Mon-day')).toEqual(['Mon', 'day'])
    expect(splitWordSyllables('banana', 'ba-na-na')).toEqual(['ba', 'na', 'na'])
  })

  it('keeps hyphenated and apostrophized words intact', () => {
    expect(splitWordSyllables('hard-working', 'hard·work·ing')).toEqual(['hard', '-work', 'ing'])
    expect(splitWordSyllables('T-shirt', 'T·shirt')).toEqual(['T', '-shirt'])
    expect(splitWordSyllables("o'clock", "o·'clock")).toEqual(['o', "'clock"])
  })

  it('falls back to the whole word when syllable counts do not match', () => {
    expect(splitWordSyllables('discover', 'dis-sco-ver')).toEqual(['discover'])
    expect(splitWordSyllables('run', 'run')).toEqual(['run'])
    expect(splitWordSyllables('ice cream', '')).toEqual(['ice cream'])
    expect(splitWordSyllables('', 'ha-ppy')).toEqual([])
  })

  it('cycles through the syllable color palette', () => {
    expect(syllableColor(0)).toBe('var(--appx-syllable-0, #1d4ed8)')
    expect(syllableColor(1)).not.toBe(syllableColor(0))
    expect(syllableColor(6)).toBe(syllableColor(0))
  })

  it('parses syllable phonetics only when the segment count matches', () => {
    expect(parseSyllablePhonetics('bə·ˈnɑː·nə', 3)).toEqual(['bə', 'ˈnɑː', 'nə'])
    expect(parseSyllablePhonetics('bə-ˈnɑː-nə', 3)).toEqual(['bə', 'ˈnɑː', 'nə'])
    expect(parseSyllablePhonetics('bə·ˈnɑː', 3)).toEqual([])
    expect(parseSyllablePhonetics('', 3)).toEqual([])
    expect(parseSyllablePhonetics(null, 3)).toEqual([])
  })

  it('capitalizes only the first syllable for display', () => {
    expect(syllableDisplayText('ba', 0)).toBe('Ba')
    expect(syllableDisplayText('na', 1)).toBe('na')
    expect(syllableDisplayText('', 0)).toBe('')
  })

  it('maps syllable highlight classes', () => {
    expect(syllableHighlightClass(0, -1)).toBe('is-all')
    expect(syllableHighlightClass(1, 1)).toBe('is-on')
    expect(syllableHighlightClass(0, 1)).toBe('is-dim')
  })
})
