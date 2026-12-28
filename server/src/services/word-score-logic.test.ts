import { describe, expect, it } from 'vitest'
import {
  attempted,
  buildWordScoreRefreshSnapshot,
  dailyAttempted,
  dueInDays,
  mapWordScoreListRow,
  nextScoreColumns,
  scoreStateOf,
  type DueStatRow,
  type WordScoreListSourceRow
} from './word-score-logic'

describe('word score logic', () => {
  it('converts score columns to and from state', () => {
    expect(scoreStateOf(null)).toEqual({
      score: 0,
      scoreSuccesses: 0,
      wrongStreak: 0
    })
    expect(scoreStateOf({ score: 80, scoreSuccesses: 2, wrongStreak: 1 })).toEqual(
      { score: 80, scoreSuccesses: 2, wrongStreak: 1 }
    )
    expect(nextScoreColumns({ score: 0, scoreSuccesses: 0, wrongStreak: 0 }, 'good', 1))
      .toEqual({ score: 60, scoreSuccesses: 1, wrongStreak: 0 })
    expect(nextScoreColumns({ score: 90, scoreSuccesses: 3, wrongStreak: 0 }, 'again', 1))
      .toEqual({ score: 80, scoreSuccesses: 3, wrongStreak: 1 })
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
        overall: 85,
        typing: 0,
        recognizePracticed: true,
        writePracticed: true
      },
      todayScore: 69,
      practiced: true,
      data: {
        score: 85,
        recognizeScore: 85,
        writeScore: 80,
        typingScore: 0,
        todayScore: 69,
        todayDate: '2026-12-24',
        practiced: true
      }
    })
  })

  it('leaves recognition to the stored reading score when only typing stats exist', () => {
    const snapshot = buildWordScoreRefreshSnapshot(
      [],
      [{ mode: 'recall', score: 90, practiceCount: 1 }],
      [],
      '2026-12-24'
    )
    expect(snapshot).toEqual({
      breakdown: {
        recognize: 0,
        write: 90,
        overall: 9,
        typing: 90,
        recognizePracticed: false,
        writePracticed: true
      },
      todayScore: 0,
      practiced: true,
      data: {
        score: 9,
        recognizeScore: 0,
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
    expect(snapshot.todayScore).toBe(45)
    expect(snapshot.data).toEqual({
      score: 0,
      recognizeScore: 0,
      writeScore: 0,
      typingScore: 0,
      todayScore: 45,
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
      updatedAt,
      battery: null,
      dueInDays: null,
      recognizeDueInDays: null,
      writeDueInDays: null
    })
    expect(mapWordScoreListRow(row, '2026-12-25').todayScore).toBe(0)
  })

  it('counts days until the next review, matching the due lists', () => {
    const day = (offset: number) => new Date(Date.parse('2026-12-24T00:00:00+08:00') + offset * 86_400_000)
    const stat = (
      skill: string,
      due: number,
      reviewed: number,
      opts: { score?: number; recentLapse?: boolean } = {}
    ): DueStatRow => ({
      skill,
      score: opts.score ?? 100,
      practiceCount: 1,
      due: day(due),
      lastReview: day(reviewed),
      lastPractice: day(reviewed),
      recentLapse: opts.recentLapse ?? false,
      // 稳定期 8 天、到期保持率 0.9 的复习卡：电量在间隔内从 100 掉到 0。
      stability: 8,
      difficulty: 5,
      reps: 1,
      lapses: 0,
      fsrsState: 'Review',
      learningSteps: 0,
      scheduledDays: 0
    })
    const lanes = (stats: Parameters<typeof dueInDays>[0], rows: Parameters<typeof dueInDays>[1] = []) =>
      dueInDays(stats, rows, '2026-12-24', day(0))
    const at = (...args: Parameters<typeof lanes>) => lanes(...args).all

    expect(at([])).toBeNull()
    expect(at([stat('reading', 7, -1)])).toBe(7)
    expect(at([stat('reading', -3, -5)])).toBe(0)
    // 拼读只看最近一次复习的模式：很久以前的跟写到期不算
    expect(at([stat('follow', -10, -20), stat('dictation', 30, -5)])).toBe(30)
    // 认读和拼写取较早到期的
    expect(at([stat('reading', 20, -1), stat('recall', 3, -1)])).toBe(3)
    expect(at([stat('reading', 20, -1, { recentLapse: true })])).toBe(0)
    expect(at([stat('reading', 20, -1)], [{ skill: 'reading', attempts: 2, lastCorrect: false }])).toBe(0)
    // 认读过期不影响拼写自己的下次时间
    expect(lanes([stat('reading', -3, -9), stat('dictation', 7, 0)])).toMatchObject({ all: 0, recognize: 0, write: 7 })
    expect(lanes([stat('reading', 7, -1)], [{ skill: 'typing', attempts: 1, lastCorrect: false }])).toMatchObject({
      all: 0,
      recognize: 7,
      write: 0
    })

    // 电量：没练过 null；刚复习完按合成满格（只认读最高 90）；随遗忘曲线往下掉；到期/逾期/当天答错见底
    const battery = (...args: Parameters<typeof lanes>) => lanes(...args).battery
    expect(battery([])).toBeNull()
    expect(battery([stat('reading', 8, 0)])).toBe(90)
    expect(battery([stat('reading', -1, -9)])).toBe(0)
    expect(battery([stat('reading', 20, -1, { recentLapse: true })])).toBe(0)
    expect(battery([stat('reading', 20, -1)], [{ skill: 'reading', attempts: 2, lastCorrect: false }])).toBe(0)
    // 间隔 8 天、已过 6 天：电量在 0–50 之间（约两成）
    const mid = battery([stat('reading', 2, -6)])
    expect(mid).toBeGreaterThan(0)
    expect(mid).toBeLessThan(50)
    // 总电量 = 认读 × 0.9 + 拼写 × 0.1：只认读满格 = 90；认读到期只剩拼写 = 10
    expect(lanes([stat('reading', 3, 0), stat('dictation', 10, -20)])).toMatchObject({ all: 3, battery: 90 })
    expect(lanes([stat('reading', -3, -9), stat('dictation', 7, 0)])).toMatchObject({ battery: 10 })
  })

  it('counts spelling from memory as recognition in today score', () => {
    const today = (modeStats: Record<string, { attempts: number; correct: number }>) =>
      buildWordScoreRefreshSnapshot([], [], [{ skill: 'typing', dailyScore: 60, attempts: 1, modeStats }], '2026-12-24').todayScore
    expect(today({ dictation: { attempts: 1, correct: 1 } })).toBe(60)
    expect(today({ self: { attempts: 1, correct: 1 } })).toBe(60)
    expect(today({ follow: { attempts: 1, correct: 1 } })).toBe(6)
  })
})
