import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const tx = {
    chineseReviewState: { findUnique: vi.fn(), upsert: vi.fn() },
    chineseReviewLog: { create: vi.fn() },
    chineseCourseItem: { findMany: vi.fn() }
  }
  const prisma = {
    chineseCourseItem: { findUnique: vi.fn() },
    $transaction: vi.fn()
  }
  return { tx, prisma }
})

vi.mock('../prisma/client', () => ({ default: mocks.prisma }))
vi.mock('./course.service', () => ({
  ownCourse: vi.fn(async () => ({ id: 'course-1' })),
  toPointLike: (point: Record<string, unknown>) => ({ ...point })
}))

import { reviewPoint } from './review.service'
import * as sm2 from './sm2'

const today = sm2.todayText()
const dueAfterPlacement = sm2.addDays(today, 21)

beforeEach(() => {
  vi.clearAllMocks()
  mocks.tx.chineseReviewState.findUnique.mockResolvedValue(null)
  mocks.tx.chineseReviewState.upsert.mockResolvedValue({})
  mocks.tx.chineseReviewLog.create.mockResolvedValue({})
  mocks.tx.chineseCourseItem.findMany.mockResolvedValue([{ pointId: 'p2' }])
  mocks.prisma.chineseCourseItem.findUnique.mockResolvedValue({
    pointId: 'p1',
    point: {
      id: 'p1',
      kind: 'zi',
      level: 'L1',
      grade: '',
      prompt: '写“自己”的己',
      answer: '己',
      tags: '',
      source: '',
      point_key: 'k1',
      group_key: 'g1',
      sub_group_key: 'dictation',
      entry_key: 'e1',
      lemma: '己',
      question_type: 'dictation',
      audience: 'all',
      difficulty: ''
    }
  })
  mocks.prisma.$transaction.mockImplementation(
    async (fn: (tx: typeof mocks.tx) => Promise<unknown>) => fn(mocks.tx)
  )
})

describe('reviewPoint filter placement', () => {
  it('passing filter schedules the current card to the long placement interval, like its siblings', async () => {
    const result = await reviewPoint('course-1', 'u1', {
      pointId: 'p1',
      answer: '己',
      mode: 'filter'
    })

    expect(result.correct).toBe(true)
    expect(result.state).toMatchObject({
      n: 4,
      interval: 21,
      due: dueAfterPlacement,
      lapses: 0,
      last: today
    })

    const firstUpsert = mocks.tx.chineseReviewState.upsert.mock.calls[0][0] as {
      where: { learnerId_courseId_pointId: { pointId: string } }
      create: { n: number; ef: number; interval: number; due: Date; lapses: number; last: Date }
    }
    expect(firstUpsert.where.learnerId_courseId_pointId.pointId).toBe('p1')
    expect(firstUpsert.create).toMatchObject({ n: 4, ef: 2.5, interval: 21, lapses: 0 })
    expect(firstUpsert.create.due.getTime()).toBe(sm2.parseDay(dueAfterPlacement)!.getTime())
    // 同词条其它题卡也同样记为已认识
    expect(mocks.tx.chineseReviewState.upsert).toHaveBeenCalledTimes(2)
  })

  it('failing filter still schedules Again and does not mark siblings known', async () => {
    const result = await reviewPoint('course-1', 'u1', {
      pointId: 'p1',
      answer: '已',
      mode: 'filter'
    })

    expect(result.correct).toBe(false)
    expect(result.state).toMatchObject({ n: 0, interval: 1, lapses: 1 })
    expect(mocks.tx.chineseCourseItem.findMany).not.toHaveBeenCalled()
  })
})
