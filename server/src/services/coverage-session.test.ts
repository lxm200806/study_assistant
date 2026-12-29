import { expect, it, vi } from 'vitest'
import { getSessionWords } from './coverage.service'

const db = vi.hoisted(() => ({
  book: { findUnique: vi.fn() },
  learnerWordMark: { findMany: vi.fn() },
  dailyWordReview: { findFirst: vi.fn(), findMany: vi.fn() },
  vocabularyStat: { findMany: vi.fn() },
  bookStudyProgress: { findUnique: vi.fn() }
}))
vi.mock('../prisma/client', () => ({ default: db }))

it('loads full progress once without reintroducing skipped or off-topic remedial words', async () => {
  const ids = ['skip', 'other', 'wanted']
  db.book.findUnique.mockResolvedValue({
    id: 'book',
    vocabulary: ids.map((wordId, sortOrder) => ({
      wordId, sortOrder,
      word: { id: wordId, word: wordId, meaning: wordId, topic: wordId === 'other' ? 'nature' : 'daily' }
    }))
  })
  db.learnerWordMark.findMany.mockResolvedValue([{ wordId: 'skip' }])
  db.dailyWordReview.findFirst.mockResolvedValue(null)
  db.dailyWordReview.findMany.mockResolvedValue(ids.map(wordId => ({ wordId, lastCorrect: false })))
  db.vocabularyStat.findMany.mockResolvedValue([{ wordId: 'other', type: 'reading', practiceCount: 1 }])
  db.bookStudyProgress.findUnique.mockResolvedValue({ practicedWordIds: ['other'] })
  const session = await getSessionWords('student', 'sample', 10, 'smart', 'reading', 'daily')
  expect(session.words.map(word => word.id)).toEqual(['wanted'])
  expect(session.progress).toMatchObject({ wordCount: 3, practicedCount: 1 })
  expect(db.vocabularyStat.findMany).toHaveBeenCalledOnce()
  expect(db.vocabularyStat.findMany.mock.calls[0][0].where.wordId.in).toEqual(ids)
  expect(db.bookStudyProgress.findUnique).toHaveBeenCalledOnce()
})
