import { describe, expect, it } from 'vitest'
import {
  attempted,
  buildWordScoreRefreshSnapshot,
  dailyAttempted,
  mapWordScoreListRow,
  nextScoreColumns,
  scoreStateOf,
  type WordScoreListSourceRow
} from './word-score-logic'

describe('word score logic', () => {
  it('converts score columns to and from state', () => {
    expect(scoreStateOf(null)).toEqual({
      score: 0,
      scoreSuccesses: 0,
      wrongStreak: 0,
      wrongStreakHigh: false
    })
    expect(scoreStateOf({ score: 80, scoreSuccesses: 2, wrongStreak: 1, wrongStreakHigh: false })).toEqual(
      { score: 80, scoreSuccesses: 2, wrongStreak: 1, wrongStreakHigh: false }
    )
    expect(
      nextScoreColumns(
        { score: 0, scoreSuccesses: 0, wrongStreak: 0, wrongStreakHigh: false },
        'good'
      )
    ).toEqual({ score: 60, scoreSuccesses: 1, wrongStreak: 0, wrongStreakHigh: false })
    expect(
      nextScoreColumns(
        { score: 90, scoreSuccesses: 3, wrongStreak: 0, wrongStreakHigh: false },
        'again'
      )
    ).toEqual({ score: 85, scoreSuccesses: 3, wrongStreak: 1, wrongStreakHigh: true })
  })

  it('checks practice attempts', () => {
    expect(attempted(null)).toBe(false)
    expect(attempted(undefined)).toBe(false)
    expect(attempted({ practiceCount: 0 })).toBe(false)
    expect(attempted({ practiceCount: 2 })).toBe(true)
    expect(dailyAttempted(null)).toBe(false)
    expect(dailyAttempted({ attempts: 0 })).toBe(false)
    expect(dailyAttempted({ attempts: 1 })).toBe(true)
  })

  it('builds an empty refresh snapshot without attempts', () => {
    expect(buildWordScoreRefreshSnapshot([], [], [], '2026-12-24')).toEqual({
      breakdown: {
        recognize: 0,
        write: 0,
        overall: 0,
        typing: 0,
        recognizePracticed: false,
        writePracticed: false
      },
      todayScore: 0,
      practiced: false,
      data: {
        score: 0,
        recognizeScore: 0,
        writeScore: 0,
        typingScore: 0,
        todayScore: 0,
        todayDate: '',
        practiced: false
      }
    })
  })

  it('combines lifetime skills and today rows', () => {
    const snapshot = buildWordScoreRefreshSnapshot(
      [
        { type: 'reading', score: 70, practiceCount: 2 },
        { type: 'listening', score: 85, practiceCount: 1 },
        { type: 'writing', score: 80, practiceCount: 2 }
      ],
      [{ mode: 'follow', score: 90, practiceCount: 0 }],
      [
        { skill: 'reading', dailyScore: 70, attempts: 2 },
        { skill: 'typing', dailyScore: 60, attempts: 1 },
        { skill: 'writing', dailyScore: 0, attempts: 0 }
      ],
      '2026-12-24'
    )
    expect(snapshot).toEqual({
      breakdown: {
        recognize: 85,
        write: 80,
        overall: 82,
        typing: 0,
        recognizePracticed: true,
        writePracticed: true
      },
      todayScore: 64,
      practiced: true,
      data: {
        score: 82,
        recognizeScore: 85,
        writeScore: 80,
        typingScore: 0,
        todayScore: 64,
        todayDate: '2026-12-24',
        practiced: true
      }
    })
  })

  it('derives scores from typing modes only', () => {
    const snapshot = buildWordScoreRefreshSnapshot(
      [],
      [{ mode: 'recall', score: 90, practiceCount: 1 }],
      [],
      '2026-12-24'
    )
    expect(snapshot).toEqual({
      breakdown: {
        recognize: 77,
        write: 90,
        overall: 85,
        typing: 90,
        recognizePracticed: true,
        writePracticed: true
      },
      todayScore: 0,
      practiced: true,
      data: {
        score: 85,
        recognizeScore: 77,
        writeScore: 90,
        typingScore: 90,
        todayScore: 0,
        todayDate: '',
        practiced: true
      }
    })
  })

  it('keeps today score even when there is no lifetime practice', () => {
    const snapshot = buildWordScoreRefreshSnapshot(
      [],
      [],
      [{ skill: 'reading', dailyScore: 50, attempts: 1 }],
      '2026-12-24'
    )
    expect(snapshot.practiced).toBe(false)
    // 今日分和综合分同一套权重：只有认读时乘 40%。
    expect(snapshot.todayScore).toBe(20)
    expect(snapshot.data).toEqual({
      score: 0,
      recognizeScore: 0,
      writeScore: 0,
      typingScore: 0,
      todayScore: 20,
      todayDate: '2026-12-24',
      practiced: false
    })
  })

  it('maps list rows with label and today-date gating', () => {
    const updatedAt = new Date('2026-12-24T00:00:00Z')
    const row: WordScoreListSourceRow = {
      wordId: 'w1',
      score: 95,
      recognizeScore: 90,
      writeScore: 80,
      typingScore: 70,
      todayScore: 88,
      todayDate: '2026-12-24',
      practiced: true,
      updatedAt,
      word: { word: 'may', meaning: '五月' }
    }
    expect(mapWordScoreListRow(row, '2026-12-24')).toEqual({
      wordId: 'w1',
      word: 'may',
      meaning: '五月',
      score: 95,
      label: '掌握',
      recognizeScore: 90,
      writeScore: 80,
      typingScore: 70,
      todayScore: 88,
      practiced: true,
      updatedAt
    })
    expect(mapWordScoreListRow(row, '2026-12-25').todayScore).toBe(0)
  })
})
