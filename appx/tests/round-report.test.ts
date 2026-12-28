import { describe, expect, it } from 'vitest'
import { averageScore, buildRoundReportRow, gainText, nextSeenText, scoreSnapshotsById } from '@/utils/round-report'

describe('round report helpers', () => {
  it('indexes score snapshots by wordId', () => {
    const map = scoreSnapshotsById([
      { wordId: 'w1', score: 70, todayScore: 60 },
      { wordId: 'w2', score: 80, todayScore: 90 }
    ])
    expect(map.get('w1')).toEqual({ score: 70, todayScore: 60, dueInDays: null })
    expect(map.get('w2')).toEqual({ score: 80, todayScore: 90, dueInDays: null })
    expect(map.get('missing')).toBeUndefined()
  })

  it('builds a report row with score defaults', () => {
    const base = { id: 'w1', word: 'may', display: 'May', meaning: '五月' }
    expect(buildRoundReportRow(base, { score: 75, todayScore: 80 }, true, false)).toEqual({
      id: 'w1',
      word: 'May',
      meaning: '五月',
      correct: true,
      isNew: false,
      score: 75,
      todayScore: 80,
      gain: 0,
      dueInDays: null
    })
    expect(buildRoundReportRow(base, undefined, false, true)).toMatchObject({
      word: 'May',
      correct: false,
      isNew: true,
      score: 0,
      todayScore: 0
    })
  })

  it('shows score change since the round started and when to review again', () => {
    const base = { id: 'w1', word: 'may', meaning: '五月' }
    const rows = [{ wordId: 'w1', score: 70, todayScore: 60, dueInDays: 0, recognizeDueInDays: 0, writeDueInDays: 7 }]
    const gainOf = (before: Map<string, number> | null) =>
      buildRoundReportRow(base, scoreSnapshotsById(rows, before, 'write').get('w1'), true, false)
    expect(gainOf(new Map([['w1', 60]]))).toMatchObject({ gain: 10, dueInDays: 7 })
    expect(gainOf(new Map()).gain).toBe(70)
    expect(gainOf(null).gain).toBe(0)
    expect([gainText(10), gainText(-10), gainText(0)]).toEqual(['+10', '−10', ''])
    expect([null, 0, 1, 29].map(days => nextSeenText(days))).toEqual(['', '今天还要练', '明天再见', '29 天后再见'])
    expect(nextSeenText(0, '该复习了')).toBe('该复习了')
  })

  it('averages rows with rounding', () => {
    expect(averageScore([], 'score')).toBe(0)
    expect(
      averageScore(
        [
          { score: 60, todayScore: 70 },
          { score: 75, todayScore: 80 }
        ],
        'todayScore'
      )
    ).toBe(75)
  })
})
