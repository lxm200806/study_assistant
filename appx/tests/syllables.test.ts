import { describe, expect, it } from 'vitest'
import { splitWordSyllables, syllableColor } from '../utils/syllables'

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
    expect(syllableColor(0)).toBe('#1d4ed8')
    expect(syllableColor(1)).not.toBe(syllableColor(0))
    expect(syllableColor(6)).toBe(syllableColor(0))
  })
})
