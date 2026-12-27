import { describe, expect, it } from 'vitest'
import { shiftWeek, weekDelta, weekTitle } from '@/utils/weekly-report'
import { readingLevelText } from '@/utils/reading-report'
import { buildListCards } from '@/utils/typing-session'

describe('report helpers', () => {
  it('moves between weeks across months and years', () => {
    expect(shiftWeek('2026-12-28', 1)).toBe('2027-01-04')
    expect(shiftWeek('2027-01-04', -2)).toBe('2026-12-21')
  })

  it('labels the week and compares with the previous one', () => {
    expect(weekTitle('2026-12-28', '2027-01-03', true)).toBe('本周 · 12月28日～1月3日')
    expect(weekTitle('2026-12-21', '2026-12-27', false)).toBe('12月21日～12月27日')
    expect([weekDelta(5, 2), weekDelta(1, 3), weekDelta(2, 2)]).toEqual(['比上周多 3', '比上周少 2', '和上周一样'])
    expect(weekDelta(67, 100, ' 个百分点')).toBe('比上周少 33 个百分点')
  })

  it('builds one dictation card per listed word', () => {
    const cards = buildListCards(3, 'dictation')
    expect(cards.map(card => card.wordIndex).sort()).toEqual([0, 1, 2])
    expect(cards.every(card => card.mode === 'dictation')).toBe(true)
  })

  it('explains reading levels', () => {
    expect(readingLevelText('easy')).toContain('独立阅读')
    expect(readingLevelText('hard')).toContain('偏难')
  })
})
