import { beforeEach, describe, expect, it, vi } from 'vitest'
import { submitTypingAnswer } from './typing.service'

const db = vi.hoisted(() => {
  const tx = {
    typingModeStat: { findMany: vi.fn().mockResolvedValue([{ mode: 'follow', practiceCount: 1, score: 0 }]) },
    vocabularyStat: { findMany: vi.fn().mockResolvedValue([]) },
    dailyWordReview: {
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockImplementation(({ data }) => data)
    },
    wordScore: { upsert: vi.fn() },
    learnerWordMark: { findUnique: vi.fn(), deleteMany: vi.fn(), upsert: vi.fn() }
  }
  return {
    ...tx,
    vocabulary: { findUnique: vi.fn() },
    $transaction: (fn: (client: typeof tx) => unknown) => fn(tx)
  }
})
vi.mock('../prisma/client', () => ({ default: db }))

describe('typing answer writes', () => {
  const marks = db.learnerWordMark
  beforeEach(() => {
    vi.clearAllMocks()
    db.vocabulary.findUnique.mockResolvedValue({ id: 'w' })
    marks.findUnique.mockResolvedValue(null)
  })

  it('does not delete a non-existent mark for a correct answer', async () => {
    expect(await submitTypingAnswer('l', 'w', true, 'follow')).toMatchObject({ inWrongBook: false })
    expect(marks.deleteMany).not.toHaveBeenCalled()
    expect(marks.upsert).not.toHaveBeenCalled()
    expect(db.vocabulary.findUnique).toHaveBeenCalledWith({ where: { id: 'w' }, select: { id: true } })
    expect(db.dailyWordReview.create).toHaveBeenCalledOnce()
  })

  it('preserves favorites and removes wrong status only on graduation', async () => {
    marks.findUnique.mockResolvedValue({ favorite: true, inWrongBook: true, wrongStreak: 2 })
    const result = await submitTypingAnswer('l', 'w', true, 'follow')
    expect(result).toMatchObject({ favorite: true, inWrongBook: false, wrongStreak: 0 })
    expect(marks.upsert).toHaveBeenCalledOnce()
    expect(marks.deleteMany).not.toHaveBeenCalled()
  })

  it('still deletes the last mark when a word graduates', async () => {
    marks.findUnique.mockResolvedValue({ inWrongBook: true, wrongStreak: 2 })
    await submitTypingAnswer('l', 'w', true, 'follow')
    expect(marks.deleteMany).toHaveBeenCalledWith({ where: { learnerId: 'l', wordId: 'w' } })
    expect(marks.upsert).not.toHaveBeenCalled()
  })

  it('persists a newly wrong word and rejects unknown vocabulary', async () => {
    expect(await submitTypingAnswer('l', 'w', false, 'follow')).toMatchObject({ inWrongBook: true })
    expect(marks.upsert).toHaveBeenCalledOnce()
    db.vocabulary.findUnique.mockResolvedValue(null)
    await expect(submitTypingAnswer('l', 'missing', true, 'follow')).rejects.toThrow('WORD_NOT_FOUND')
    expect(db.dailyWordReview.create).toHaveBeenCalledOnce()
  })
})
