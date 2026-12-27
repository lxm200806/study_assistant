import { describe, expect, it } from 'vitest'
import { stuckWords, summarizeWeek, weekAdvice, weekStartOf, type WeekReview } from './weekly-report-logic'

function review(partial: Partial<WeekReview> & Pick<WeekReview, 'wordId' | 'date'>): WeekReview {
  return {
    attempts: 1,
    correctCount: 1,
    firstTryCorrect: true,
    lastCorrect: true,
    wasReview: true,
    settledAt: null,
    updatedAt: new Date(`${partial.date}T12:00:00+08:00`),
    ...partial
  }
}

describe('weekStartOf', () => {
  it('returns the Monday of the natural week', () => {
    expect(weekStartOf('2026-12-27')).toBe('2026-12-21') // 周日
    expect(weekStartOf('2026-12-21')).toBe('2026-12-21')
    expect(weekStartOf('2027-01-02')).toBe('2026-12-28')
  })
})

describe('stuckWords', () => {
  it('keeps words wrong twice or still wrong, most wrong first', () => {
    const rows = [
      review({ wordId: 'once-fixed', date: '2026-12-21', attempts: 2, correctCount: 1 }),
      review({ wordId: 'twice', date: '2026-12-21', attempts: 2, correctCount: 1 }),
      review({ wordId: 'twice', date: '2026-12-22', attempts: 2, correctCount: 1 }),
      review({ wordId: 'still-wrong', date: '2026-12-23', attempts: 1, correctCount: 0, lastCorrect: false })
    ]
    expect(stuckWords(rows)).toEqual([
      { wordId: 'twice', wrong: 2 },
      { wordId: 'still-wrong', wrong: 1 }
    ])
  })
})

describe('summarizeWeek', () => {
  const logs = [
    { date: '2026-12-21', wordCount: 5, phraseCount: 0, durationMs: 600_000 },
    { date: '2026-12-21', wordCount: 0, phraseCount: 0, durationMs: 300_000 }, // 同一天的拼写场次
    { date: '2026-12-24', wordCount: 0, phraseCount: 0, durationMs: 120_000 },
    { date: '2026-12-28', wordCount: 9, phraseCount: 0, durationMs: 900_000 }
  ]
  const rows = [
    review({ wordId: 'kept', date: '2026-12-21' }),
    review({ wordId: 'kept', date: '2026-12-22' }),
    review({ wordId: 'new', date: '2026-12-22', wasReview: false }),
    review({ wordId: 'screened', date: '2026-12-22', wasReview: false, settledAt: new Date() }),
    review({ wordId: 'lost', date: '2026-12-23', attempts: 2, correctCount: 0, firstTryCorrect: false, lastCorrect: false }),
    review({ wordId: 'next-week', date: '2026-12-28' })
  ]
  const { summary, days, stuck } = summarizeWeek('2026-12-21', logs, rows)

  it('counts only this week', () => {
    expect(summary).toEqual({
      activeDays: 4,
      minutes: 17,
      newWords: 1,
      remembered: 1,
      practicedWords: 4,
      accuracy: 67
    })
    expect(days).toHaveLength(7)
    expect(days[1]).toEqual({ date: '2026-12-22', words: 3, minutes: 0 })
    expect(stuck).toEqual([{ wordId: 'lost', wrong: 2 }])
  })

  it('gives one thing to do', () => {
    expect(weekAdvice(summary, stuck)).toMatchObject({ type: 'dictation', wordIds: ['lost'] })
    expect(weekAdvice({ ...summary, activeDays: 2 }, [])).toMatchObject({ type: 'more_days' })
    expect(weekAdvice(summary, [])).toMatchObject({ type: 'keep' })
    const empty = summarizeWeek('2027-01-04', logs, rows)
    expect(empty.summary.accuracy).toBeNull()
    expect(weekAdvice(empty.summary, empty.stuck)).toMatchObject({ type: 'start' })
  })
})
