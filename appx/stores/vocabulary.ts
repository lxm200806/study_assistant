import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { bookAPI, statsAPI, trainingAPI, vocabularyAPI } from '@/services/learning'
import { unwrapStorage } from '@/platform/storage'
import type {
  Book,
  BookProgress,
  DailyStats,
  DueCount,
  MeaningType,
  PracticeResult,
  ServerStats,
  SessionMode,
  SessionUnitMeta,
  SkillType,
  StudySettings,
  Vocabulary
} from '@/types/learning'
import type { VocabularyMapData } from '@/types/map'

const DEFAULT_BOOK_CODE = 'mse-ket'

function emptyServerStats(): ServerStats {
  return {
    listening: { total: 0, mastered: 0, avgMastery: 0 },
    speaking: { total: 0, mastered: 0, avgMastery: 0 },
    reading: { total: 0, mastered: 0, avgMastery: 0 },
    writing: { total: 0, mastered: 0, avgMastery: 0 }
  }
}

const BOOK_CODE_ALIASES: Record<string, string> = {
  kew1: 'kew1200',
  kew2: 'kew1200',
  kew3: 'kew1200',
  'kew1200-1': 'kew1200',
  'kew1200-2': 'kew1200',
  'kew1200-3': 'kew1200',
  'kew4500-1': 'kew4500',
  'kew4500-2': 'kew4500',
  'kew4500-3': 'kew4500',
  'kew4500-4': 'kew4500',
  'kew7200-1': 'kew7200',
  'kew7200-2': 'kew7200',
  'kew7200-3': 'kew7200',
  ket: 'mse-ket',
  pet: 'mse-pet',
  MSE_KET: 'mse-ket',
  MSE_PET: 'mse-pet'
}

function canonicalBookCode(code: string): string {
  return BOOK_CODE_ALIASES[code] ?? code
}

export const useVocabularyStore = defineStore('vocabulary', () => {
  const books = ref<Book[]>([])
  const currentBookCode = ref(DEFAULT_BOOK_CODE)
  const meaningType = ref<MeaningType>('chinese')
  const studySettings = ref<StudySettings>({
    wordsPerGroup: 10,
    groupCount: 1,
    sessionMode: 'smart'
  })
  const bookProgress = ref<BookProgress | null>(null)
  const dueCount = ref<DueCount>({ dueCount: 0, overdueCount: 0 })
  const serverStats = ref<ServerStats>(emptyServerStats())
  const serverStatsLoaded = ref(false)
  const dailyStats = ref<DailyStats>({ date: '', wordCount: 0, goal: 30, streak: 0, progress: 0 })
  const vocabularyList = ref<Vocabulary[]>([])
  const sessionTokens = ref<string[]>([])
  const lastSessionUnit = ref<SessionUnitMeta | null>(null)
  const bookMapData = ref<VocabularyMapData | null>(null)
  const mineMapData = ref<VocabularyMapData | null>(null)
  const globalMapData = ref<VocabularyMapData | null>(null)

  const getCurrentBook = computed<Book | null>(() => {
    const code = currentBookCode.value
    if (code.length === 0) return null
    const match = books.value.find((book: Book) => book.code === code)
    return match ?? null
  })

  async function loadBooks(): Promise<void> {
    try {
      const result = await bookAPI.list()
      if (Array.isArray(result.data)) books.value = result.data
    } catch (error) {
      console.error('Failed to load books:', error)
    }
  }

  function loadSettings(): void {
    const rawBook = uni.getStorageSync('currentBookCode')
    const savedBook = unwrapStorage<string>(rawBook)
    const savedMeaning = unwrapStorage<MeaningType>(uni.getStorageSync('meaningType'))
    const savedSettings = unwrapStorage<StudySettings>(uni.getStorageSync('studySettings'))

    if (savedBook != null && savedBook.length > 0) {
      currentBookCode.value = canonicalBookCode(savedBook)
    }
    if (savedMeaning != null) meaningType.value = savedMeaning
    if (savedSettings != null) {
      const rawMode = savedSettings.sessionMode as string
      const mode: SessionMode =
        rawMode === 'random' || rawMode === 'recheck' ? 'smart' : savedSettings.sessionMode
      studySettings.value = {
        wordsPerGroup: savedSettings.wordsPerGroup > 0 ? savedSettings.wordsPerGroup : 10,
        groupCount: 1,
        sessionMode: mode != null ? mode : 'smart'
      }
    }
  }

  function setCurrentBook(code: string): void {
    const next = canonicalBookCode(code)
    currentBookCode.value = next
    uni.setStorageSync('currentBookCode', next)
  }

  function setMeaningType(type: MeaningType): void {
    meaningType.value = type
    uni.setStorageSync('meaningType', type)
  }

  function setStudySettings(settings: Partial<StudySettings>): void {
    studySettings.value = { ...studySettings.value, ...settings }
    uni.setStorageSync('studySettings', studySettings.value)
  }

  async function loadBookProgress(bookCode?: string): Promise<void> {
    const code = bookCode != null && bookCode.length > 0 ? bookCode : currentBookCode.value
    if (code.length === 0) return
    try {
      const result = await bookAPI.progress(code)
      bookProgress.value = result.data ?? null
    } catch (error) {
      console.error('Failed to load book progress:', error)
    }
  }

  async function loadDueCount(bookCode?: string, trainingType?: string): Promise<void> {
    const code = bookCode != null && bookCode.length > 0 ? bookCode : currentBookCode.value
    if (code.length === 0) return
    try {
      const result = await bookAPI.dueCount(code, trainingType)
      dueCount.value = result.data ?? { dueCount: 0, overdueCount: 0 }
    } catch (error) {
      console.error('Failed to load due count:', error)
    }
  }

  async function loadServerStats(): Promise<void> {
    try {
      const result = await vocabularyAPI.stats()
      if (result.data != null) {
        serverStats.value = result.data
        serverStatsLoaded.value = true
      }
    } catch (error) {
      console.error('Failed to load server stats:', error)
    }
  }

  async function loadSessionVocabulary(
    count = 10,
    trainingType: SkillType = 'reading',
    mode: SessionMode = 'smart',
    unit?: string
  ): Promise<Vocabulary[]> {
    const code = currentBookCode.value
    if (code.length === 0) {
      vocabularyList.value = []
      return []
    }
    const result = await bookAPI.session(code, count, mode, trainingType, unit)
    const data = result.data
    if (data == null) {
      vocabularyList.value = []
      return []
    }
    vocabularyList.value = data.words ?? []
    if (data.progress != null) bookProgress.value = data.progress
    lastSessionUnit.value = data.unit ?? null
    if (data.sessionToken != null && data.sessionToken.length > 0) {
      addSessionToken(data.sessionToken)
    }
    return vocabularyList.value
  }

  function addSessionToken(token: string): void {
    if (token.length === 0 || sessionTokens.value.indexOf(token) >= 0) return
    sessionTokens.value = [...sessionTokens.value, token].slice(-50)
  }

  function resetSessionTokens(): void {
    sessionTokens.value = []
  }

  async function practiceWord(
    wordId: string,
    type: SkillType,
    isCorrect: boolean,
    familiar?: boolean
  ): Promise<PracticeResult | null> {
    try {
      const result = await trainingAPI.practice(wordId, type, isCorrect, familiar)
      return result.data ?? null
    } catch (error) {
      console.error('Failed to sync practice:', error)
      throw error
    }
  }

  async function completeSession(wordIds: string[]): Promise<{ newlyCovered: number; newWordIds: string[] }> {
    const empty = { newlyCovered: 0, newWordIds: [] as string[] }
    const code = currentBookCode.value
    if (code.length === 0 || wordIds.length === 0) return empty
    if (sessionTokens.value.length === 0) {
      console.warn('Skipped session completion: no session token')
      return empty
    }
    try {
      const result = await trainingAPI.completeSession(code, wordIds, sessionTokens.value)
      await loadBookProgress(code)
      await loadServerStats()
      await loadDailyStats()
      const newlyCovered = result.newlyCovered ?? result.data?.newlyCovered ?? 0
      const newWordIds = result.data?.newWordIds ?? []
      return { newlyCovered, newWordIds }
    } catch (error) {
      console.error('Failed to complete session:', error)
      return empty
    }
  }

  function setSessionMode(mode: SessionMode): void {
    if (mode === 'unit') return
    setStudySettings({ sessionMode: mode })
  }

  function ensureBookSelected(): boolean {
    if (currentBookCode.value.length === 0) {
      uni.showToast({ title: '请先选择词汇书', icon: 'none' })
      return false
    }
    return true
  }

  async function loadBookMap(
    bookCode?: string,
    trainingType?: string,
    list?: { page: number; filter: string; q: string }
  ): Promise<void> {
    const code = bookCode != null && bookCode.length > 0 ? bookCode : currentBookCode.value
    if (code.length === 0) return
    const result = list
      ? await statsAPI.bookMapPage(code, list)
      : await statsAPI.bookMap(code, trainingType)
    bookMapData.value = result.data ?? null
  }

  async function loadMineMap(): Promise<void> {
    const result = await statsAPI.mineMap()
    mineMapData.value = result.data ?? null
  }

  async function loadGlobalMap(): Promise<void> {
    const result = await statsAPI.globalMap()
    globalMapData.value = result.data ?? null
  }

  async function loadDailyStats(): Promise<void> {
    try {
      const goal = uni.getStorageSync('dailyGoal')
      const result = await statsAPI.daily()
      const data = result.data
      if (data == null) return
      const nextGoal = typeof goal === 'number' && goal > 0 ? goal : data.goal
      dailyStats.value = {
        date: data.date,
        wordCount: data.wordCount,
        goal: nextGoal,
        streak: data.streak,
        progress: nextGoal > 0 ? Math.min(100, Math.round((data.wordCount / nextGoal) * 100)) : 0
      }
    } catch (error) {
      console.error('Failed to load daily stats:', error)
    }
  }

  function getTypeStats(type: SkillType): { total: number; mastered: number; avgMastery: number } {
    return serverStats.value[type]
  }

  function resetLearnerState(): void {
    bookProgress.value = null
    dueCount.value = { dueCount: 0, overdueCount: 0 }
    serverStats.value = emptyServerStats()
    serverStatsLoaded.value = false
    dailyStats.value = { date: '', wordCount: 0, goal: 30, streak: 0, progress: 0 }
    vocabularyList.value = []
    sessionTokens.value = []
    lastSessionUnit.value = null
    bookMapData.value = null
    mineMapData.value = null
    globalMapData.value = null
  }

  return {
    books,
    currentBookCode,
    meaningType,
    studySettings,
    bookProgress,
    dueCount,
    serverStats,
    serverStatsLoaded,
    dailyStats,
    vocabularyList,
    sessionTokens,
    lastSessionUnit,
    bookMapData,
    mineMapData,
    globalMapData,
    getCurrentBook,
    loadBooks,
    loadSettings,
    setCurrentBook,
    setMeaningType,
    setStudySettings,
    setSessionMode,
    ensureBookSelected,
    loadBookProgress,
    loadDueCount,
    loadServerStats,
    loadDailyStats,
    loadSessionVocabulary,
    addSessionToken,
    resetSessionTokens,
    practiceWord,
    completeSession,
    loadBookMap,
    loadMineMap,
    loadGlobalMap,
    getTypeStats,
    resetLearnerState
  }
})
