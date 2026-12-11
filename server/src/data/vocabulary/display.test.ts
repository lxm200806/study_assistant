import { describe, expect, it } from 'vitest'
import { loadProperNouns, resolveWordDisplay, titleCase } from './display'
import { loadHeteronyms } from './heteronyms'

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december'
]
const MONTH_HOMOGRAPHS = new Set(['march', 'may', 'august'])
const WEEKDAYS = [
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'
]

describe('titleCase', () => {
  it('capitalizes significant words and keeps small words inside lowercase', () => {
    expect(titleCase('monday')).toBe('Monday')
    expect(titleCase("mother's day")).toBe("Mother's Day")
    expect(titleCase('the great wall')).toBe('The Great Wall')
    expect(titleCase("new year's day")).toBe("New Year's Day")
    expect(titleCase('a tale of two cities')).toBe('A Tale of Two Cities')
  })

  it('capitalizes each part of hyphenated names', () => {
    expect(titleCase('sino-japanese')).toBe('Sino-Japanese')
    expect(titleCase('mid-autumn festival')).toBe('Mid-Autumn Festival')
  })
})

describe('resolveWordDisplay', () => {
  it('uses heteronym display rules for month senses', () => {
    expect(resolveWordDisplay('may', 'month')).toEqual({ display: 'May', wordClass: 'month' })
    expect(resolveWordDisplay('march', 'month')).toEqual({ display: 'March', wordClass: 'month' })
    expect(resolveWordDisplay('august', 'month')).toEqual({ display: 'August', wordClass: 'month' })
  })

  it('keeps homograph defaults lowercase', () => {
    for (const word of ['may', 'march', 'august']) {
      expect(resolveWordDisplay(word)).toEqual({ display: '', wordClass: '' })
    }
    // china 默认义是“瓷器”，国家义走独立义项，不能按词形大写。
    expect(resolveWordDisplay('china')).toEqual({ display: '', wordClass: '' })
  })

  it('splits the country China from porcelain china', () => {
    expect(resolveWordDisplay('china', 'country')).toEqual({ display: 'China', wordClass: 'country' })
  })

  it('resolves default proper nouns by class', () => {
    expect(resolveWordDisplay('monday')).toEqual({ display: 'Monday', wordClass: 'weekday' })
    expect(resolveWordDisplay('english')).toEqual({ display: 'English', wordClass: 'language' })
    expect(resolveWordDisplay('christmas')).toEqual({ display: 'Christmas', wordClass: 'festival' })
    expect(resolveWordDisplay('youtube')).toEqual({ display: 'YouTube', wordClass: 'brand' })
  })

  it('covers all months and weekdays', () => {
    for (const month of MONTHS) {
      const senseKey = MONTH_HOMOGRAPHS.has(month) ? 'month' : ''
      expect(resolveWordDisplay(month, senseKey).display, month).toBe(titleCase(month))
    }
    for (const weekday of WEEKDAYS) {
      expect(resolveWordDisplay(weekday).display, weekday).toBe(titleCase(weekday))
    }
  })

  it('keeps registry keys normalized and away from homograph defaults', () => {
    const proper = loadProperNouns()
    for (const key of proper.keys()) {
      expect(key, key).toBe(key.toLowerCase())
      expect(key.includes('#'), key).toBe(false)
    }
    for (const word of MONTH_HOMOGRAPHS) {
      expect(proper.has(word), word).toBe(false)
    }
    const heteronyms = loadHeteronyms()
    for (const word of MONTH_HOMOGRAPHS) {
      expect(heteronyms.get(`${word}#month`)?.displayCase, word).toBe('title')
      expect(heteronyms.get(`${word}#month`)?.wordClass, word).toBe('month')
    }
  })
})
