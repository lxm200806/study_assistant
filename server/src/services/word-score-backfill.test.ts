import type { DailyWordReview, TypingModeStat, VocabularyStat } from '@prisma/client'
import { describe, expect, it } from 'vitest'
import { replayWordScores } from './word-score-backfill'

const NOW = new Date('2026-12-28T12:00:00+08:00')
const TODAY = '2026-12-28'

function row(skill: string, date: string, extra: Partial<DailyWordReview> = {}): DailyWordReview {
  const at = new Date(`${date}T09:00:00+08:00`)
  return {
    learnerId: 'l', wordId: 'w', skill, date,
    firstTryCorrect: true, lastCorrect: true, scoreSettledAt: null,
    modeStats: skill === 'typing' ? { dictation: { attempts: 1, correct: 1 } } : {},
    createdAt: at, updatedAt: at,
    ...extra
  } as DailyWordReview
}

const vocabStat = (type: string, extra: Partial<VocabularyStat> = {}) =>
  ({ type, practiceCount: 1, correctCount: 1, stability: 2.3, ...extra }) as VocabularyStat

const typingStat = (mode: string, extra: Partial<TypingModeStat> = {}) =>
  ({ mode, practiceCount: 2, correctCount: 2, stability: 2.3, reps: 2, lapses: 0, ...extra }) as TypingModeStat

describe('replayWordScores', () => {
  it('counts spelling from memory as recognition and builds the missing reading card', () => {
    const result = replayWordScores([row('typing', '2026-12-20')], [], [], NOW)
    expect(result.typing.get('dictation')?.score).toBe(60)
    expect(result.vocab.get('reading')?.score).toBe(60)
    expect(result.vocabCards.get('reading')?.practiceCount).toBe(1)
  })

  it('caps recognition at 90', () => {
    const stats = [vocabStat('reading', { practiceCount: 30, correctCount: 30, stability: 2000 })]
    expect(replayWordScores([], stats, [], NOW).vocab.get('reading')?.score).toBe(90)
  })

  it('leaves an unfinished row of today to the live settlement', () => {
    const rows = [
      row('reading', '2026-12-20'),
      row('reading', TODAY, { firstTryCorrect: false, lastCorrect: false })
    ]
    expect(replayWordScores(rows, [vocabStat('reading')], [], NOW).vocab.get('reading')?.score).toBe(60)
  })

  it('replays a wrong answer of today that was already scored', () => {
    const rows = [
      row('reading', '2026-12-20'),
      row('reading', TODAY, { firstTryCorrect: false, lastCorrect: false, scoreSettledAt: NOW })
    ]
    expect(replayWordScores(rows, [vocabStat('reading')], [], NOW).vocab.get('reading')?.score).toBe(50)
  })

  it('seeds recognition for old spelling records that have no daily rows', () => {
    const result = replayWordScores([], [], [typingStat('recall')], NOW)
    expect(result.typing.get('recall')?.score).toBe(60)
    expect(result.vocab.get('reading')?.score).toBe(60)
    expect(result.vocabCards.get('reading')).toMatchObject({ practiceCount: 2, correctCount: 2 })
  })
})
