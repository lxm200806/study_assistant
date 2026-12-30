import { beforeEach, describe, expect, it, vi } from 'vitest'
import { submitTypingAnswer } from './typing.service'

const db = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    learnerWordMark: { deleteMany: vi.fn(), upsert: vi.fn() }
  }
  return {
    ...tx,
    $transaction: (fn: (client: typeof tx) => unknown) => fn(tx)
  }
})
vi.mock('../prisma/client', () => ({ default: db }))

describe('typing answer writes', () => {
  const marks = db.learnerWordMark
  const snapshot = (mark: unknown) => [{ mark, typingStats: [{ mode: 'follow', practiceCount: 1, score: 0 }] }]
  beforeEach(() => {
    vi.clearAllMocks()
    db.$queryRaw.mockResolvedValue(snapshot(null))
  })

  it('does not delete a non-existent mark for a correct answer', async () => {
    expect(await submitTypingAnswer('l', 'w', true, 'follow')).toMatchObject({ inWrongBook: false })
    expect(marks.deleteMany).not.toHaveBeenCalled()
    expect(marks.upsert).not.toHaveBeenCalled()
    expect(db.$queryRaw).toHaveBeenCalledOnce()
    expect(db.$executeRaw).toHaveBeenCalledOnce()
    expect(db.$executeRaw.mock.calls[0][0].sql).not.toContain('zy_log_training_record')
  })

  it('preserves favorites and removes wrong status only on graduation', async () => {
    db.$queryRaw.mockResolvedValue(snapshot({ favorite: true, inWrongBook: true, wrongStreak: 2 }))
    const result = await submitTypingAnswer('l', 'w', true, 'follow')
    expect(result).toMatchObject({ favorite: true, inWrongBook: false, wrongStreak: 0 })
    expect(marks.upsert).toHaveBeenCalledOnce()
    expect(marks.deleteMany).not.toHaveBeenCalled()
  })

  it('still deletes the last mark when a word graduates', async () => {
    db.$queryRaw.mockResolvedValue(snapshot({ inWrongBook: true, wrongStreak: 2 }))
    await submitTypingAnswer('l', 'w', true, 'follow')
    expect(marks.deleteMany).toHaveBeenCalledWith({ where: { learnerId: 'l', wordId: 'w' } })
    expect(marks.upsert).not.toHaveBeenCalled()
  })

  it('persists a newly wrong word and rejects unknown vocabulary', async () => {
    expect(await submitTypingAnswer('l', 'w', false, 'follow')).toMatchObject({ inWrongBook: true })
    expect(marks.upsert).toHaveBeenCalledOnce()
    db.$queryRaw.mockResolvedValue([])
    await expect(submitTypingAnswer('l', 'missing', true, 'follow')).rejects.toThrow('WORD_NOT_FOUND')
    expect(db.$executeRaw).toHaveBeenCalledOnce()
  })
})
