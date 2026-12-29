import { describe, expect, it } from 'vitest'
import {
  DAILY_NEW_WORD_LIMIT,
  pickSmartQueue,
  planDailyNew,
  stableUnit,
  type SmartQueueCandidate
} from './smart-queue'

function candidate(partial: Partial<SmartQueueCandidate> & Pick<SmartQueueCandidate, 'id'>): SmartQueueCandidate {
  return {
    order: 0,
    score: 0,
    isNew: false,
    due: false,
    weak: false,
    recentWrong: false,
    lapses: 0,
    ...partial
  }
}

describe('smart queue quotas', () => {
  it('does not rank ineligible words; preserves due ties, recent errors and new-word fallback', () => {
    const ignored = candidate({ id: 'familiar' })
    Object.defineProperty(ignored, 'score', { get: () => { throw new Error('unnecessary ranking') } })
    const pool = [
      ignored,
      candidate({ id: 'new-wrong', isNew: true, recentWrong: true, score: 99 }),
      candidate({ id: 'wrong', recentWrong: true, score: 90 }),
      candidate({ id: 'b', due: true, dueMs: 2 }),
      candidate({ id: 'a', due: true, dueMs: 1 }),
      candidate({ id: 'later', weak: true })
    ]
    expect(pickSmartQueue(pool, { count: 5, dailyNewRemaining: 0 })).toEqual(['wrong', 'a', 'b', 'later'])
    expect(pickSmartQueue(pool, { count: 3, dailyNewRemaining: 1 })).toEqual(['a', 'b', 'new-wrong'])
  })

  it('caps new words at 30% and keeps due/weak words at half or more', () => {
    const candidates = [
      ...Array.from({ length: 20 }, (_, i) => candidate({ id: `new-${i}`, order: i, isNew: true, score: 1000 - i })),
      ...Array.from({ length: 20 }, (_, i) =>
        candidate({ id: `weak-${i}`, order: i, weak: true, due: i % 2 === 0, score: 900 - i })
      ),
      ...Array.from({ length: 10 }, (_, i) => candidate({ id: `rest-${i}`, order: i, score: 100 - i }))
    ]

    const picked = pickSmartQueue(candidates, { count: 10, dailyNewRemaining: 20 })
    const newCount = picked.filter(id => id.startsWith('new-')).length
    const weakCount = picked.filter(id => id.startsWith('weak-')).length
    expect(picked).toHaveLength(10)
    expect(newCount).toBeLessThanOrEqual(3)
    expect(weakCount).toBeGreaterThanOrEqual(5)
  })

  it('respects the remaining daily new-word allowance', () => {
    const candidates = [
      ...Array.from({ length: 10 }, (_, i) => candidate({ id: `new-${i}`, order: i, isNew: true, score: 1000 })),
      ...Array.from({ length: 10 }, (_, i) => candidate({ id: `weak-${i}`, order: i, weak: true, score: 10 }))
    ]
    const picked = pickSmartQueue(candidates, { count: 10, dailyNewRemaining: 0 })
    expect(picked.filter(id => id.startsWith('new-'))).toHaveLength(0)
    expect(picked).toHaveLength(10)
  })

  it('never exceeds the daily allowance when the pool is all new words', () => {
    const candidates = Array.from({ length: 20 }, (_, i) =>
      candidate({ id: `new-${i}`, order: i, isNew: true, score: 1000 - i })
    )
    const picked = pickSmartQueue(candidates, { count: 10, dailyNewRemaining: 4 })
    expect(picked).toHaveLength(4)
  })

  it('never lets a weak-flagged new word bypass the daily allowance', () => {
    const candidates = [
      ...Array.from({ length: 5 }, (_, i) =>
        candidate({ id: `new-weak-${i}`, order: i, isNew: true, weak: true, score: 2000 - i })
      ),
      ...Array.from({ length: 10 }, (_, i) =>
        candidate({ id: `weak-${i}`, order: i, weak: true, score: 100 - i })
      )
    ]

    const none = pickSmartQueue(candidates, { count: 10, dailyNewRemaining: 0 })
    expect(none.filter(id => id.startsWith('new-'))).toHaveLength(0)
    expect(none).toHaveLength(10)

    const one = pickSmartQueue(candidates, { count: 10, dailyNewRemaining: 1 })
    expect(one.filter(id => id.startsWith('new-'))).toHaveLength(1)
    expect(one).toHaveLength(10)
  })

  it('limits leeches and recent wrong words', () => {
    const candidates = [
      ...Array.from({ length: 10 }, (_, i) =>
        candidate({ id: `wrong-${i}`, order: i, weak: true, recentWrong: true, lapses: 5, score: 1000 - i })
      ),
      ...Array.from({ length: 10 }, (_, i) => candidate({ id: `due-${i}`, order: i, weak: true, score: 900 - i }))
    ]
    const picked = pickSmartQueue(candidates, { count: 10, dailyNewRemaining: 0 })
    expect(picked.filter(id => id.startsWith('wrong-')).length).toBeLessThanOrEqual(2)
  })

  it('fills the group with new words when nothing is due or weak', () => {
    const candidates = [
      ...Array.from({ length: 10 }, (_, i) => candidate({ id: `old-${i}`, order: i, score: 500 - i })),
      ...Array.from({ length: 10 }, (_, i) => candidate({ id: `new-${i}`, order: i, isNew: true, score: 100 - i }))
    ]
    const picked = pickSmartQueue(candidates, { count: 10, dailyNewRemaining: 10 })
    expect(picked.filter(id => id.startsWith('new-'))).toHaveLength(10)
    expect(picked.filter(id => id.startsWith('old-'))).toHaveLength(0)
  })

  it('keeps a few review words and gives the rest of the group to new words', () => {
    const candidates = [
      ...Array.from({ length: 2 }, (_, i) => candidate({ id: `weak-${i}`, order: i, weak: true, score: 900 - i })),
      ...Array.from({ length: 10 }, (_, i) => candidate({ id: `old-${i}`, order: i, score: 400 - i })),
      ...Array.from({ length: 10 }, (_, i) => candidate({ id: `new-${i}`, order: i, isNew: true, score: 100 - i }))
    ]
    const picked = pickSmartQueue(candidates, { count: 10, dailyNewRemaining: 10 })
    expect(picked.filter(id => id.startsWith('weak-'))).toHaveLength(2)
    expect(picked.filter(id => id.startsWith('new-'))).toHaveLength(8)
    expect(picked.filter(id => id.startsWith('old-'))).toHaveLength(0)
  })

  it('takes the most overdue word first when scores tie', () => {
    const candidates = [
      candidate({ id: 'recent', order: 0, due: true, dueMs: 200, score: 60 }),
      candidate({ id: 'old', order: 1, due: true, dueMs: 100, score: 60 })
    ]
    expect(pickSmartQueue(candidates, { count: 1, dailyNewRemaining: 0 })).toEqual(['old'])
  })

  it('plans new words against the daily limit', () => {
    const fresh = [{ isNew: true }]
    const plan = (learnedToday: number, extraNew?: boolean) =>
      planDailyNew(fresh, { count: 10, learnedToday, extraNew })

    expect(plan(0)).toEqual({ dailyNewRemaining: 10, newLimitReached: false })
    expect(plan(DAILY_NEW_WORD_LIMIT - 2)).toEqual({ dailyNewRemaining: 2, newLimitReached: false })
    expect(plan(DAILY_NEW_WORD_LIMIT)).toEqual({ dailyNewRemaining: 0, newLimitReached: true })
    expect(plan(DAILY_NEW_WORD_LIMIT + 10, true)).toEqual({ dailyNewRemaining: 10, newLimitReached: false })
  })

  it('does not offer another group when the book has no new words left', () => {
    const plan = planDailyNew([{ isNew: false }], { count: 10, learnedToday: DAILY_NEW_WORD_LIMIT })
    expect(plan.newLimitReached).toBe(false)
  })

  it('keeps the daily jitter stable within a day', () => {
    expect(stableUnit('2026-11-25:user:word')).toBe(stableUnit('2026-11-25:user:word'))
    expect(stableUnit('2026-11-25:user:word')).not.toBe(stableUnit('2026-11-26:user:word'))
  })
})
