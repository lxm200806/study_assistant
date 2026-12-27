import { describe, expect, it, vi } from 'vitest'

const findMany = vi.hoisted(() => vi.fn())
vi.mock('../prisma/client', () => ({ default: { vocabularyStat: { findMany } } }))

import { getTrainingStats } from './vocabulary.service'

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000)

function readingStat(reviewedDaysAgo: number) {
  return {
    type: 'reading',
    practiceCount: 3,
    reps: 3,
    stability: 5,
    difficulty: 5,
    fsrsState: 'Review',
    lastReview: daysAgo(reviewedDaysAgo),
    // 复习当时存下的保持率总是 1，读取时不能直接用它。
    retrievability: 1,
    word: { word: 'apple' }
  }
}

describe('training stats mastery', () => {
  it('decays with the time since the last review', async () => {
    findMany.mockResolvedValueOnce([readingStat(0)])
    const fresh = await getTrainingStats('learner')
    findMany.mockResolvedValueOnce([readingStat(200)])
    const stale = await getTrainingStats('learner')

    expect(fresh.reading.avgMastery).toBe(5)
    expect(fresh.reading.mastered).toBe(1)
    expect(stale.reading.avgMastery).toBeLessThan(fresh.reading.avgMastery)
    expect(stale.reading.mastered).toBeLessThanOrEqual(fresh.reading.mastered)
  })
})
