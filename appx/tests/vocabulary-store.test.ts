import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const learningMocks = vi.hoisted(() => ({
  bookList: vi.fn(),
  bookProgress: vi.fn(),
  dueCount: vi.fn(),
  bookSession: vi.fn(),
  serverStats: vi.fn(),
  daily: vi.fn(),
  completeSession: vi.fn(),
  preferences: vi.fn(),
  savePreferences: vi.fn()
}))

vi.mock('@/services/learning', () => ({
  bookAPI: {
    list: learningMocks.bookList,
    progress: learningMocks.bookProgress,
    dueCount: learningMocks.dueCount,
    session: learningMocks.bookSession,
    preferences: learningMocks.preferences,
    savePreferences: learningMocks.savePreferences
  },
  vocabularyAPI: { list: vi.fn(), stats: learningMocks.serverStats },
  statsAPI: { daily: learningMocks.daily },
  trainingAPI: { completeSession: learningMocks.completeSession }
}))

import { useVocabularyStore } from '@/stores/vocabulary'

let storage: Map<string, unknown>

async function flushAsync(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0))
}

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

  it('keeps the unit book slot separate from the practice book', () => {
    const store = useVocabularyStore()
    store.setCurrentBook('ket')
    store.setUnitBook('pep-g3a-2024')

    expect(store.currentBookCode).toBe('mse-ket')
    expect(store.unitBookCode).toBe('pep-g3a-2024')
    expect(storage.get('currentBookCode')).toBe('mse-ket')
    expect(storage.get('unitBookCode')).toBe('pep-g3a-2024')

    store.loadSettings()
    expect(store.currentBookCode).toBe('mse-ket')
    expect(store.unitBookCode).toBe('pep-g3a-2024')

    store.setUnitBook('ket')
    expect(store.unitBookCode).toBe('mse-ket')
  })

  it('loads and completes a unit session against the given book', async () => {
    learningMocks.bookSession.mockResolvedValue({
      data: { words: [], progress: null, unit: null, sessionToken: 'token-1' }
    })
    learningMocks.completeSession.mockResolvedValue({
      data: { newlyCovered: 2, newWordIds: ['w1', 'w2'] }
    })
    learningMocks.bookProgress.mockResolvedValue({ data: null })
    learningMocks.serverStats.mockResolvedValue({ data: null })
    learningMocks.daily.mockResolvedValue({ data: null })

    const store = useVocabularyStore()
    store.setCurrentBook('mse-ket')
    await store.loadSessionVocabulary(5, 'reading', 'unit', 'u1', 'pep-g3a-2024')
    expect(learningMocks.bookSession).toHaveBeenCalledWith('pep-g3a-2024', 5, 'unit', 'reading', 'u1', undefined)

    const done = await store.completeSession(['w1'], 'pep-g3a-2024')
    expect(learningMocks.completeSession).toHaveBeenCalledWith('pep-g3a-2024', ['w1'], ['token-1'])
    expect(done.newlyCovered).toBe(2)
    expect(store.currentBookCode).toBe('mse-ket')
  })

  it('reports the daily new word limit and can ask for one more group', async () => {
    learningMocks.bookSession
      .mockResolvedValueOnce({ data: { words: [], progress: null, newLimitReached: true } })
      .mockResolvedValueOnce({ data: { words: [{ id: 'w1' }], progress: null } })

    const store = useVocabularyStore()
    store.setCurrentBook('mse-ket')

    await store.loadSessionVocabulary(5, 'reading', 'smart')
    expect(store.newLimitReached).toBe(true)

    const extra = await store.loadSessionVocabulary(5, 'reading', 'smart', undefined, undefined, true)
    expect(learningMocks.bookSession).toHaveBeenLastCalledWith('mse-ket', 5, 'smart', 'reading', undefined, true)
    expect(extra).toHaveLength(1)
    expect(store.newLimitReached).toBe(false)
  })

  it('syncs the local selection to the server on first sync', async () => {
    storage.set('accessToken', 'token-1')
    learningMocks.preferences.mockResolvedValue({
      data: { activeBookCode: '', unitBookCode: '' }
    })
    learningMocks.savePreferences.mockResolvedValue({
      data: { activeBookCode: 'mse-ket', unitBookCode: '' }
    })

    const store = useVocabularyStore()
    store.setCurrentBook('ket')
    await store.syncBookPreferences('learner-1', { force: true })

    expect(learningMocks.preferences).toHaveBeenCalledTimes(1)
    expect(learningMocks.savePreferences).toHaveBeenCalledWith({
      activeBookCode: 'mse-ket',
      unitBookCode: ''
    })
    expect(storage.get('bookPrefsOwner')).toBe('learner-1')
    expect(storage.get('currentBookCode')).toBe('mse-ket')
  })

  it('pushes selections to the server after the learner is synced', async () => {
    storage.set('accessToken', 'token-1')
    storage.set('currentBookCode', 'mse-ket')
    storage.set('bookPrefsOwner', 'learner-1')
    learningMocks.preferences.mockResolvedValue({
      data: { activeBookCode: 'mse-ket', unitBookCode: '' }
    })
    learningMocks.savePreferences.mockResolvedValue({
      data: { activeBookCode: 'mse-pet', unitBookCode: '' }
    })

    const store = useVocabularyStore()
    await store.syncBookPreferences('learner-1', { force: true })
    expect(store.currentBookCode).toBe('mse-ket')

    store.setCurrentBook('pet')
    expect(storage.get('bookPrefsDirty')).toBe('1')
    await flushAsync()

    expect(learningMocks.savePreferences).toHaveBeenCalledWith({
      activeBookCode: 'mse-pet',
      unitBookCode: ''
    })
    expect(storage.has('bookPrefsDirty')).toBe(false)
  })

  it('pulls server preferences when another device changed them', async () => {
    storage.set('accessToken', 'token-1')
    storage.set('currentBookCode', 'mse-ket')
    storage.set('bookPrefsOwner', 'learner-1')
    learningMocks.preferences.mockResolvedValue({
      data: { activeBookCode: 'pep-g3a-2024', unitBookCode: 'pep-g4a-2025' }
    })

    const store = useVocabularyStore()
    await store.syncBookPreferences('learner-1', { force: true })

    expect(store.currentBookCode).toBe('pep-g3a-2024')
    expect(store.unitBookCode).toBe('pep-g4a-2025')
    expect(storage.get('currentBookCode')).toBe('pep-g3a-2024')
    expect(storage.get('unitBookCode')).toBe('pep-g4a-2025')
    expect(learningMocks.savePreferences).not.toHaveBeenCalled()
  })

  it('discards the previous learner selection when switching learner', async () => {
    storage.set('accessToken', 'token-1')
    storage.set('currentBookCode', 'pep-g3a-2024')
    storage.set('unitBookCode', 'pep-g4a-2025')
    storage.set('bookPrefsOwner', 'learner-1')
    learningMocks.preferences.mockResolvedValue({
      data: { activeBookCode: 'zhongkao', unitBookCode: '' }
    })

    const store = useVocabularyStore()
    await store.syncBookPreferences('learner-2', { force: true })

    expect(store.currentBookCode).toBe('zhongkao')
    expect(store.unitBookCode).toBe('')
    expect(storage.get('currentBookCode')).toBe('zhongkao')
    expect(storage.has('unitBookCode')).toBe(false)
    expect(storage.get('bookPrefsOwner')).toBe('learner-2')
    expect(learningMocks.savePreferences).not.toHaveBeenCalled()
  })

  it('clears local selection for a new learner with no server preference', async () => {
    storage.set('accessToken', 'token-1')
    storage.set('currentBookCode', 'pep-g3a-2024')
    storage.set('unitBookCode', 'pep-g4a-2025')
    storage.set('bookPrefsOwner', 'learner-1')
    learningMocks.preferences.mockResolvedValue({
      data: { activeBookCode: '', unitBookCode: '' }
    })

    const store = useVocabularyStore()
    await store.syncBookPreferences('learner-2', { force: true })

    expect(storage.has('currentBookCode')).toBe(false)
    expect(storage.has('unitBookCode')).toBe(false)
    expect(store.unitBookCode).toBe('')
    expect(storage.get('bookPrefsOwner')).toBe('learner-2')
    expect(learningMocks.savePreferences).not.toHaveBeenCalled()
  })

  it('keeps local changes when the push fails and retries on next sync', async () => {
    storage.set('accessToken', 'token-1')
    storage.set('currentBookCode', 'mse-ket')
    storage.set('bookPrefsOwner', 'learner-1')
    learningMocks.preferences.mockResolvedValue({
      data: { activeBookCode: 'mse-ket', unitBookCode: '' }
    })
    const store = useVocabularyStore()
    await store.syncBookPreferences('learner-1', { force: true })

    learningMocks.savePreferences.mockRejectedValueOnce(new Error('offline'))
    store.setCurrentBook('mse-pet')
    await flushAsync()
    expect(storage.get('bookPrefsDirty')).toBe('1')
    expect(storage.get('currentBookCode')).toBe('mse-pet')

    learningMocks.preferences.mockClear()
    learningMocks.savePreferences.mockResolvedValue({
      data: { activeBookCode: 'mse-pet', unitBookCode: '' }
    })
    await store.syncBookPreferences('learner-1', { force: true })

    expect(learningMocks.preferences).not.toHaveBeenCalled()
    expect(learningMocks.savePreferences).toHaveBeenLastCalledWith({
      activeBookCode: 'mse-pet',
      unitBookCode: ''
    })
    expect(storage.has('bookPrefsDirty')).toBe(false)
    expect(store.currentBookCode).toBe('mse-pet')
  })
})
