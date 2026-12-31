import { expect, it, vi } from 'vitest'
import { getSessionWords } from './coverage.service'
import { todayKey } from '../utils/date-key'

const db = vi.hoisted(() => ({
  book: { findUnique: vi.fn() },
  learnerWordMark: { findMany: vi.fn() },
  dailyWordReview: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  vocabularyStat: { findMany: vi.fn() },
  bookStudyProgress: { findUnique: vi.fn(), create: vi.fn() },
  learner: { findUnique: vi.fn() },
  systemSetting: { findUnique: vi.fn() },
  learningWordProjection: { findMany: vi.fn() },
  $transaction: vi.fn()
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
  db.dailyWordReview.count.mockResolvedValue(3)
  db.dailyWordReview.findMany.mockResolvedValue(ids.map(wordId => ({
    wordId, date: todayKey(), skill: 'reading', lastCorrect: false
  })))
  db.vocabularyStat.findMany.mockResolvedValue([{ wordId: 'other', type: 'reading', practiceCount: 1 }])
  db.bookStudyProgress.findUnique.mockResolvedValue({ practicedWordIds: ['other'] })
  db.learningWordProjection.findMany.mockResolvedValue([])
  db.learner.findUnique.mockResolvedValue({ dailyNewWordTarget: null })
  db.systemSetting.findUnique.mockResolvedValue(null)
  const session = await getSessionWords('student', 'sample', 10, 'smart', 'reading', 'daily')
  expect(session.words.map(word => word.id)).toEqual(['wanted'])
  expect(session.progress).toMatchObject({ wordCount: 3, practicedCount: 1 })
  expect(db.vocabularyStat.findMany).toHaveBeenCalledOnce()
  expect(db.vocabularyStat.findMany.mock.calls[0][0].where.wordId.in).toEqual(ids)
  expect(db.bookStudyProgress.findUnique).toHaveBeenCalledOnce()
  expect(db.dailyWordReview.findFirst).not.toHaveBeenCalled()
  expect(db.dailyWordReview.count).toHaveBeenCalledOnce()
  // 当日行（补救/同日重复）与待结算行分两条查询并行。
  expect(db.dailyWordReview.findMany).toHaveBeenCalledTimes(2)
})

it('keeps first session read-only, including a completed new word awaiting score only', async () => {
  vi.clearAllMocks()
  const vocabulary = Array.from({ length: 1200 }, (_, i) => ({
    wordId: `w${i}`, sortOrder: i, word: { id: `w${i}`, word: 'sample', meaning: 'sample' }
  }))
  db.book.findUnique.mockResolvedValue({ id: 'big', vocabulary })
  db.learnerWordMark.findMany.mockResolvedValue([])
  db.dailyWordReview.count.mockResolvedValue(1)
  db.dailyWordReview.findMany.mockResolvedValue([{
    wordId: 'w0', skill: 'reading', date: todayKey(), wasReview: false, lastCorrect: true,
    modeStats: {}, scoreSettledAt: null, settledAt: null
  }])
  db.vocabularyStat.findMany.mockResolvedValue([])
  db.bookStudyProgress.findUnique.mockResolvedValue(null)
  db.learningWordProjection.findMany.mockResolvedValue([])
  db.learner.findUnique.mockResolvedValue({ dailyNewWordTarget: null })
  db.systemSetting.findUnique.mockResolvedValue(null)
  const result = await getSessionWords('student', 'big', 10, 'smart', 'reading')
  expect(result.words).toHaveLength(10)
  expect(result.words.map(w => w.id)).not.toContain('w0')
  expect(db.bookStudyProgress.create).not.toHaveBeenCalled()
  expect(db.$transaction).not.toHaveBeenCalled()
  expect(db.vocabularyStat.findMany.mock.calls[0][0].where.wordId).toBeUndefined()
})
