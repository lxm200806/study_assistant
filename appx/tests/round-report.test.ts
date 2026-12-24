import { describe, expect, it } from 'vitest'
import { averageScore, buildRoundReportRow, scoreSnapshotsById } from '@/utils/round-report'

describe('round report helpers', () => {
  it('indexes score snapshots by wordId', () => {
    const map = scoreSnapshotsById([
      { wordId: 'w1', score: 70, todayScore: 60 },
      { wordId: 'w2', score: 80, todayScore: 90 }
    ])
    expect(map.get('w1')).toEqual({ score: 70, todayScore: 60 })
    expect(map.get('w2')).toEqual({ score: 80, todayScore: 90 })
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
      todayScore: 80
    })
    expect(buildRoundReportRow(base, undefined, false, true)).toMatchObject({
      word: 'May',
      correct: false,
      isNew: true,
      score: 0,
      todayScore: 0
    })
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
