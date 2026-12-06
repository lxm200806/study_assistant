import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const learningMocks = vi.hoisted(() => ({
  bookList: vi.fn(),
  bookProgress: vi.fn(),
  dueCount: vi.fn(),
  serverStats: vi.fn(),
  daily: vi.fn()
}))

vi.mock('@/services/learning', () => ({
  bookAPI: {
    list: learningMocks.bookList,
    progress: learningMocks.bookProgress,
    dueCount: learningMocks.dueCount
  },
  vocabularyAPI: { list: vi.fn(), stats: learningMocks.serverStats },
  statsAPI: { daily: learningMocks.daily }
}))

import { useVocabularyStore } from '@/stores/vocabulary'

let storage: Map<string, unknown>

beforeEach(() => {
  storage = new Map()
  setActivePinia(createPinia())
  vi.stubGlobal('uni', {
    getStorageSync: (key: string) => (storage.has(key) ? storage.get(key) : ''),
    setStorageSync: (key: string, value: unknown) => {
      storage.set(key, value)
    },
    removeStorageSync: (key: string) => {
      storage.delete(key)
    }
  })
  vi.clearAllMocks()
})

describe('appx vocabulary store', () => {
  it('loads books and selects a canonical book code', async () => {
    learningMocks.bookList.mockResolvedValue({
      data: [
        {
          id: 'book-1',
          code: 'pep-g3a-2024',
          name: '人教 PEP 三上',
          description: '',
          level: '小学三上',
          wordCount: 106,
          isFree: true
        }
      ]
    })

    const store = useVocabularyStore()
    await store.loadBooks()
    expect(store.books.length).toBe(1)

    store.setCurrentBook('ket')
    expect(store.currentBookCode).toBe('mse-ket')
    expect(storage.get('currentBookCode')).toBe('mse-ket')
  })

  it('loads daily progress and skill stats', async () => {
    learningMocks.daily.mockResolvedValue({
      data: { date: '2026-12-06', wordCount: 10, goal: 30, streak: 1, progress: 33 }
    })
    learningMocks.serverStats.mockResolvedValue({
      data: {
        listening: { total: 0, mastered: 0, avgMastery: 0 },
        speaking: { total: 0, mastered: 0, avgMastery: 0 },
        reading: { total: 10, mastered: 0, avgMastery: 2 },
        writing: { total: 0, mastered: 0, avgMastery: 0 }
      }
    })

    const store = useVocabularyStore()
    await store.loadDailyStats()
    await store.loadServerStats()

    expect(store.dailyStats.wordCount).toBe(10)
    expect(store.dailyStats.progress).toBe(33)
    expect(store.getTypeStats('reading').total).toBe(10)
  })
})
