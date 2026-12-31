import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { bookAPI, statsAPI, trainingAPI, vocabularyAPI } from '@/services/learning'
import { getAuthToken } from '@/services/client'
import { unwrapStorage } from '@/platform/storage'
import type {
  Book,
  BookPreferences,
  BookProgress,
  DailyStats,
  DueCount,
  MeaningType,
  PracticeResult,
  ServerStats,
  SessionMode,
  SessionUnitMeta,
  SkillStat,
  SkillType,
  StudySettings,
  Vocabulary
} from '@/types/learning'
import type { VocabularyMapData } from '@/types/map'

const DEFAULT_BOOK_CODE = 'mse-ket'
/** 刷词词书（认读/拼写）；按单元学的课本词书单独存，互不影响 */
const UNIT_BOOK_STORAGE_KEY = 'unitBookCode'
/** 本地词书选择属于哪位 learner（用于切换学生时隔离） */
const BOOK_PREFS_OWNER_KEY = 'bookPrefsOwner'
/** 本地有尚未上传服务端的词书选择 */
const BOOK_PREFS_DIRTY_KEY = 'bookPrefsDirty'

function emptyServerStats(): ServerStats {
  return {
    listening: { total: 0, mastered: 0, avgMastery: 0, phraseTotal: 0, phraseMastered: 0 },
    speaking: { total: 0, mastered: 0, avgMastery: 0, phraseTotal: 0, phraseMastered: 0 },
    reading: { total: 0, mastered: 0, avgMastery: 0, phraseTotal: 0, phraseMastered: 0 },
    writing: { total: 0, mastered: 0, avgMastery: 0, phraseTotal: 0, phraseMastered: 0 }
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
  const unitBookCode = ref('')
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
  const dailyStats = ref<DailyStats>({ date: '', wordCount: 0, phraseCount: 0, goal: 30, streak: 0, progress: 0 })
  const vocabularyList = ref<Vocabulary[]>([])
  const sessionTokens = ref<string[]>([])
  const lastSessionUnit = ref<SessionUnitMeta | null>(null)
  const newLimitReached = ref(false)
  const bookMapData = ref<VocabularyMapData | null>(null)
  const mineMapData = ref<VocabularyMapData | null>(null)
  const globalMapData = ref<VocabularyMapData | null>(null)

  let prefLearnerId = ''
  let prefChangeSeq = 0
  let prefPushChain: Promise<void> = Promise.resolve()
  let prefSyncPromise: Promise<void> | null = null
  let prefSyncedLearnerId = ''

  const getCurrentBook = computed<Book | null>(() => {
    const code = currentBookCode.value
    if (code.length === 0) return null
    const match = books.value.find((book: Book) => book.code === code)
    return match ?? null
  })

  const getUnitBook = computed<Book | null>(() => {
    const code = unitBookCode.value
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
    const rawUnitBook = uni.getStorageSync(UNIT_BOOK_STORAGE_KEY)
    const savedUnitBook = unwrapStorage<string>(rawUnitBook)
    const savedMeaning = unwrapStorage<MeaningType>(uni.getStorageSync('meaningType'))
    const savedSettings = unwrapStorage<StudySettings>(uni.getStorageSync('studySettings'))

    if (savedBook != null && savedBook.length > 0) {
      currentBookCode.value = canonicalBookCode(savedBook)
    }
    if (savedUnitBook != null && savedUnitBook.length > 0) {
      unitBookCode.value = canonicalBookCode(savedUnitBook)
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
    queuePreferencePush()
  }

  function setUnitBook(code: string): void {
    const next = canonicalBookCode(code)
    unitBookCode.value = next
    uni.setStorageSync(UNIT_BOOK_STORAGE_KEY, next)
    queuePreferencePush()
  }

  function readStoredText(key: string): string {
    const value = unwrapStorage<string>(uni.getStorageSync(key))
    return value != null ? value.trim() : ''
  }

  function readLocalPreferences(): BookPreferences {
    const active = readStoredText('currentBookCode')
    const unit = readStoredText(UNIT_BOOK_STORAGE_KEY)
    return {
      activeBookCode: active.length > 0 ? canonicalBookCode(active) : '',
      unitBookCode: unit.length > 0 ? canonicalBookCode(unit) : '',
      dailyNewWordTarget: Number(unwrapStorage<number>(uni.getStorageSync('dailyNewWordTarget')) || 0)
    }
  }

  /** 直接写入本地词书选择（不发请求），空串表示清空该槽位 */
  function applyLocalPreferences(activeCode: string, unitCode: string): void {
    const active = activeCode.length > 0 ? canonicalBookCode(activeCode) : ''
    const unit = unitCode.length > 0 ? canonicalBookCode(unitCode) : ''
    if (active.length > 0) {
      currentBookCode.value = active
      uni.setStorageSync('currentBookCode', active)
    } else {
      currentBookCode.value = DEFAULT_BOOK_CODE
      uni.removeStorageSync('currentBookCode')
    }
    if (unit.length > 0) {
      unitBookCode.value = unit
      uni.setStorageSync(UNIT_BOOK_STORAGE_KEY, unit)
    } else {
      unitBookCode.value = ''
      uni.removeStorageSync(UNIT_BOOK_STORAGE_KEY)
    }
  }

  function markPrefsDirty(): void {
    uni.setStorageSync(BOOK_PREFS_DIRTY_KEY, '1')
  }

  function clearPrefsDirty(): void {
    uni.removeStorageSync(BOOK_PREFS_DIRTY_KEY)
  }

  async function fetchRemotePreferences(): Promise<BookPreferences | null> {
    try {
      const result = await bookAPI.preferences()
      const data = result.data
      if (data == null) return null
      const active = typeof data.activeBookCode === 'string' ? data.activeBookCode.trim() : ''
      const unit = typeof data.unitBookCode === 'string' ? data.unitBookCode.trim() : ''
      return {
        activeBookCode: active.length > 0 ? canonicalBookCode(active) : '',
        unitBookCode: unit.length > 0 ? canonicalBookCode(unit) : '',
        dailyNewWordTarget: Number(data.dailyNewWordTarget || 0)
      }
    } catch (_) {
      return null
    }
  }

  async function pushLocalPreferences(): Promise<boolean> {
    const seq = prefChangeSeq
    const snapshot = readLocalPreferences()
    const patch: Partial<BookPreferences> = { unitBookCode: snapshot.unitBookCode }
    if (snapshot.dailyNewWordTarget > 0) patch.dailyNewWordTarget = snapshot.dailyNewWordTarget
    if (snapshot.activeBookCode.length > 0) patch.activeBookCode = snapshot.activeBookCode
    try {
      await bookAPI.savePreferences(patch)
      if (seq === prefChangeSeq) clearPrefsDirty()
      return true
    } catch (_) {
      markPrefsDirty()
      return false
    }
  }

  /** 本地选择变化后尽快同步服务端；未登录或尚未完成首次同步时只留本地 */
  function queuePreferencePush(): void {
    if (getAuthToken() == null) return
    if (prefLearnerId.length === 0) return
    if (readStoredText(BOOK_PREFS_OWNER_KEY) !== prefLearnerId) return
    prefChangeSeq += 1
    markPrefsDirty()
    prefPushChain = prefPushChain
      .then(async () => {
        await pushLocalPreferences()
      })
      .catch(() => undefined)
  }

  /**
   * 同步当前 learner 的词书选择：本地优先，服务端按 learner 保存。
   * - 本地有未上传的改动：先上传本地
   * - 首次同步（含旧版本本地数据）：服务端已有值优先，否则把本地选择上传
   * - 切换了 learner：丢弃上一位学生的本地选择，以服务端为准
   */
  async function syncBookPreferences(
    learnerId: string | null,
    opts: { force?: boolean } = {}
  ): Promise<void> {
    const learner = learnerId != null ? learnerId.trim() : ''
    if (learner.length === 0) return
    if (getAuthToken() == null) return
    if (prefSyncPromise != null) return prefSyncPromise
    if (opts.force !== true && prefSyncedLearnerId === learner) return

    const task = (async () => {
      try {
        await prefPushChain
        const owner = readStoredText(BOOK_PREFS_OWNER_KEY)
        if (owner.length > 0 && owner !== learner) {
          // 切换了 learner：上一位学生的本地选择不能沿用
          applyLocalPreferences('', '')
          clearPrefsDirty()
        }
        prefLearnerId = learner

        const effectiveOwner = readStoredText(BOOK_PREFS_OWNER_KEY)
        const effectiveDirty = readStoredText(BOOK_PREFS_DIRTY_KEY) === '1'

        if (effectiveOwner.length === 0 && !effectiveDirty) {
          // 首次同步：服务端已有值优先，否则保留本地选择并上传迁移
          const remote = await fetchRemotePreferences()
          if (remote == null) return
          const local = readLocalPreferences()
          const merged: BookPreferences = {
            activeBookCode:
              remote.activeBookCode.length > 0 ? remote.activeBookCode : local.activeBookCode,
            unitBookCode: remote.unitBookCode.length > 0 ? remote.unitBookCode : local.unitBookCode,
            dailyNewWordTarget: remote.dailyNewWordTarget > 0 ? remote.dailyNewWordTarget : local.dailyNewWordTarget
          }
          applyLocalPreferences(merged.activeBookCode, merged.unitBookCode)
          if (merged.dailyNewWordTarget > 0) uni.setStorageSync('dailyNewWordTarget', merged.dailyNewWordTarget)
          if (
            merged.activeBookCode !== remote.activeBookCode ||
            merged.unitBookCode !== remote.unitBookCode
            || merged.dailyNewWordTarget !== remote.dailyNewWordTarget
          ) {
            const uploaded = await pushLocalPreferences()
            if (!uploaded) return
          }
          clearPrefsDirty()
          uni.setStorageSync(BOOK_PREFS_OWNER_KEY, learner)
          return
        }

        if (effectiveDirty) {
          const uploaded = await pushLocalPreferences()
          if (!uploaded) return
        } else {
          const remote = await fetchRemotePreferences()
          if (remote == null) return
          applyLocalPreferences(remote.activeBookCode, remote.unitBookCode)
          uni.setStorageSync('dailyNewWordTarget', remote.dailyNewWordTarget)
        }
        uni.setStorageSync(BOOK_PREFS_OWNER_KEY, learner)
      } finally {
        prefSyncedLearnerId = learner
        prefSyncPromise = null
      }
    })()
    prefSyncPromise = task
    return task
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
    unit?: string,
    bookCode?: string,
    extraNew?: boolean
  ): Promise<Vocabulary[]> {
    newLimitReached.value = false
    const code = bookCode != null && bookCode.length > 0 ? canonicalBookCode(bookCode) : currentBookCode.value
    if (code.length === 0) {
      vocabularyList.value = []
      return []
    }
    const result = await bookAPI.session(code, count, mode, trainingType, unit, extraNew)
    const data = result.data
    if (data == null) {
      vocabularyList.value = []
      return []
    }
    vocabularyList.value = data.words ?? []
    if (data.progress != null) bookProgress.value = data.progress
    lastSessionUnit.value = data.unit ?? null
    newLimitReached.value = data.newLimitReached === true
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

  async function completeSession(
    wordIds: string[],
    bookCode?: string
  ): Promise<{ newlyCovered: number; newWordIds: string[] }> {
    const empty = { newlyCovered: 0, newWordIds: [] as string[] }
    const code = bookCode != null && bookCode.length > 0 ? canonicalBookCode(bookCode) : currentBookCode.value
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
        phraseCount: data.phraseCount ?? 0,
        goal: nextGoal,
        streak: data.streak,
        progress: nextGoal > 0 ? Math.min(100, Math.round((data.wordCount / nextGoal) * 100)) : 0
      }
    } catch (error) {
      console.error('Failed to load daily stats:', error)
    }
  }

  function getTypeStats(type: SkillType): SkillStat {
    return serverStats.value[type]
  }

  function resetLearnerState(): void {
    bookProgress.value = null
    dueCount.value = { dueCount: 0, overdueCount: 0 }
    serverStats.value = emptyServerStats()
    serverStatsLoaded.value = false
    dailyStats.value = { date: '', wordCount: 0, phraseCount: 0, goal: 30, streak: 0, progress: 0 }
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
    unitBookCode,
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
    newLimitReached,
    bookMapData,
    mineMapData,
    globalMapData,
    getCurrentBook,
    getUnitBook,
    loadBooks,
    loadSettings,
    setCurrentBook,
    setUnitBook,
    syncBookPreferences,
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
