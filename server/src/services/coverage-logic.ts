import { loadCurriculumUnits } from '../data/vocabulary/curriculum-units'
import { isPhraseWord } from '../utils/word-kind'
import {
  getPriorityScore,
  UNPRACTICED_MASTERY,
  type AggregatedWordMastery,
  type WordStatEntry
} from './mastery-aggregate.service'
import {
  buildFsrsFieldsFromStat,
  computeWeakPriorityScore,
  getWeakReason,
  type FsrsStatFields
} from './review-engine.service'
import { stableUnit, type SmartQueueCandidate } from './smart-queue'

export type SessionMode = 'coverage' | 'smart' | 'weak' | 'review' | 'unit'

/** 从按词聚合的技能统计里取指定训练类型的一条记录。 */
export function getTypeStat(
  statsMap: Map<string, WordStatEntry[]>,
  wordId: string,
  trainingType?: string
): WordStatEntry | undefined {
  if (!trainingType) return undefined
  return statsMap.get(wordId)?.find(s => s.type === trainingType)
}

/**
 * 单题优先级分数：weak / review 用 FSRS 薄弱度优先，其余模式沿用掌握度优先级并带指定技能状态。
 */
export function computeCoverageScore(
  bvWordId: string,
  statsMap: Map<string, WordStatEntry[]>,
  aggregated: AggregatedWordMastery,
  inCycle: boolean,
  mode: SessionMode,
  trainingType?: string,
  now: Date = new Date()
): number {
  const typeStat = getTypeStat(statsMap, bvWordId, trainingType)

  if (mode === 'weak' || mode === 'review') {
    if (typeStat) {
      return computeWeakPriorityScore(buildFsrsFieldsFromStat(typeStat, now), now)
    }
    if (!aggregated.practiced) return 500
    return getPriorityScore(aggregated, inCycle, undefined, now)
  }

  return getPriorityScore(aggregated, inCycle, typeStat, now)
}

/** 智能组卷的紧迫度权重，全部按“小时 / 记忆保持率 / 新词”解释，避免不可读的魔法数。 */
const SMART_DUE_BASE = 2000
const SMART_OVERDUE_HOURS_CAP = 24 * 14
const SMART_OVERDUE_HOUR_WEIGHT = 3
const SMART_NEW_BASE = 600
const SMART_NEW_NOT_IN_CYCLE = 800
const SMART_MASTERED_PENALTY = 1500
const SMART_FORGETTING_WEIGHT = 300
const SMART_WEAK_BONUS = 200
const SMART_LAPSE_WEIGHT = 30
const SMART_LAPSE_CAP = 180
const SMART_JITTER = 10

function smartFields(
  statsMap: Map<string, WordStatEntry[]>,
  wordId: string,
  type: string | undefined,
  now: Date
): FsrsStatFields | null {
  const stat = getTypeStat(statsMap, wordId, type)
  return stat ? buildFsrsFieldsFromStat(stat, now) : null
}

/** 智能组卷的候选分数：到期紧迫度 + 新词权重 + 遗忘/薄弱/遗忘曲线惩罚 + 当日稳定抖动。 */
export function computeSmartCoverageScore(
  userId: string,
  bvWordId: string,
  statsMap: Map<string, WordStatEntry[]>,
  aggregated: AggregatedWordMastery,
  practiced: boolean,
  inCycle: boolean,
  trainingType: string | undefined,
  dayKey: string,
  now: Date = new Date(),
  fsrs: FsrsStatFields | null = smartFields(statsMap, bvWordId, trainingType, now)
): number {
  const due = fsrs?.due != null && fsrs.due.getTime() <= now.getTime()
  const overdueHours = due ? (now.getTime() - fsrs!.due!.getTime()) / 3_600_000 : 0
  const overdueUrgency = Math.min(SMART_OVERDUE_HOURS_CAP, overdueHours) * SMART_OVERDUE_HOUR_WEIGHT
  const forgetting = fsrs ? (1 - fsrs.retrievability) * SMART_FORGETTING_WEIGHT : 0
  const weakBonus = fsrs && getWeakReason(fsrs, now) ? SMART_WEAK_BONUS : 0
  const lapsePenalty = fsrs ? Math.min(SMART_LAPSE_CAP, fsrs.lapses * SMART_LAPSE_WEIGHT) : 0

  let score = fsrs ? computeWeakPriorityScore(fsrs, now) : getPriorityScore(aggregated, inCycle, undefined, now)

  if (due) {
    score += SMART_DUE_BASE + overdueUrgency
  }

  // 生词优先；其它书已学过且未到期 → 大幅降权，不当新学刷
  if (!practiced) {
    score += SMART_NEW_BASE
    if (!inCycle) score += SMART_NEW_NOT_IN_CYCLE
  } else if (!due) {
    score -= SMART_MASTERED_PENALTY
  }

  // 同一天同一用户的顺序稳定，跨天再变化，避免每次刷新都换一批词。
  return score + forgetting + weakBonus - lapsePenalty + stableUnit(`${dayKey}:${userId}:${bvWordId}`) * SMART_JITTER
}

export function normalizeUnitId(unitId: string): string {
  const raw = unitId.trim()
  if (!raw) return ''
  return raw.startsWith('u') ? raw : `u${raw}`
}

/** 优先用课表 units.json 的词序；没有课表时再退回标签。 */
export function resolveUnitBookWords<T extends { wordId: string; word: { word: string; tags?: string[] } }>(
  bookCode: string,
  bookWordsAll: T[],
  unitId: string,
  units: Array<{ id: string; words?: string[] }> = loadCurriculumUnits(bookCode)
): T[] {
  const uid = normalizeUnitId(unitId)
  const unit = units.find(u => normalizeUnitId(u.id) === uid)
  if (unit?.words?.length) {
    const bySpelling = new Map(bookWordsAll.map(bv => [bv.word.word.trim().toLowerCase(), bv] as const))
    const ordered: T[] = []
    const seen = new Set<string>()
    for (const raw of unit.words) {
      const key = raw.trim().toLowerCase()
      const hit = bySpelling.get(key)
      if (!hit || seen.has(hit.wordId)) continue
      seen.add(hit.wordId)
      ordered.push(hit)
    }
    if (ordered.length) return ordered
  }

  const tag = `kew-unit:${uid}`
  return bookWordsAll.filter(bv => (bv.word.tags || []).includes(tag))
}

/** 本轮覆盖集合 = 本轮已练 + 全局已练（同技能）的词，避免跨书重复当新学。 */
export function buildCoveredSet(
  cycleWordIds: Iterable<string>,
  aggregated: Map<string, AggregatedWordMastery>,
  isPracticed: (wordId: string) => boolean
): Set<string> {
  const covered = new Set(cycleWordIds)
  for (const [wordId] of aggregated) {
    if (isPracticed(wordId)) covered.add(wordId)
  }
  return covered
}

export interface ReviewPickArgs<T> {
  bookWords: T[]
  count: number
  isDue: (bv: T) => boolean
  isPracticed: (bv: T) => boolean
  scoreOf: (bv: T, mode: 'weak' | 'review') => number
}

/** 复习模式选词：到期词优先；不足时按薄弱度补（已学词优先，整本未学退回新词兜底）。 */
export function pickReviewWords<T extends { wordId: string }>(args: ReviewPickArgs<T>): T[] {
  const { bookWords, count, isDue, isPracticed, scoreOf } = args
  const dueWords: T[] = []
  const practicedBookWords: T[] = []
  for (const bv of bookWords) {
    if (isDue(bv)) dueWords.push(bv)
    if (isPracticed(bv)) practicedBookWords.push(bv)
  }

  const selected = dueWords.slice(0, count)
  if (selected.length >= count) return selected

  const dueIds = new Set(selected.map(bv => bv.wordId))
  const fallbackPool = practicedBookWords.length
    ? practicedBookWords
    : bookWords.filter(bv => !isPracticed(bv))
  const scored = fallbackPool
    .filter(bv => !dueIds.has(bv.wordId))
    .map(bv => ({ bv, score: scoreOf(bv, 'weak') }))
    .sort((a, b) => b.score - a.score)
  return [...selected, ...scored.slice(0, count - selected.length).map(s => s.bv)]
}

export interface WeakPickArgs<T> {
  bookWords: T[]
  count: number
  isPracticed: (bv: T) => boolean
  isCovered: (bv: T) => boolean
  scoreOf: (bv: T, mode: 'weak' | 'review') => number
}

/** 薄弱模式选词：先按薄弱度练已学词；不够时再补新词（本轮已覆盖的降权）。 */
export function pickWeakWords<T extends { wordId: string }>(args: WeakPickArgs<T>): T[] {
  const { bookWords, count, isPracticed, isCovered, scoreOf } = args
  const scoredWeak = bookWords
    .filter(bv => isPracticed(bv))
    .map(bv => ({ bv, score: scoreOf(bv, 'weak') }))
    .sort((a, b) => b.score - a.score)

  let selected = scoredWeak.slice(0, count).map(s => s.bv)

  if (selected.length < count) {
    const taken = new Set(selected.map(bv => bv.wordId))
    const scoredNew = bookWords
      .filter(bv => !isPracticed(bv) && !taken.has(bv.wordId))
      .map(bv => ({ bv, score: scoreOf(bv, 'weak') + (isCovered(bv) ? -500 : 800) }))
      .sort((a, b) => b.score - a.score)
    selected = [...selected, ...scoredNew.slice(0, count - selected.length).map(s => s.bv)]
  }
  return selected
}

export interface CoveragePickArgs<T> {
  bookWords: T[]
  count: number
  isPracticed: (bv: T) => boolean
  isDue: (bv: T) => boolean
  isCovered: (bv: T) => boolean
  scoreOf: (bv: T, mode: 'weak' | 'review' | 'coverage') => number
}

/**
 * 覆盖模式选词：新学只抽「全局未练」；缺口先用到期复习补，
 * 整本几乎都学过且没有到期词时，才回落到弱词，避免空场。
 */
export function pickCoverageWords<T extends { wordId: string }>(args: CoveragePickArgs<T>): T[] {
  const { bookWords, count, isPracticed, isDue, isCovered, scoreOf } = args
  const newLearning = bookWords.filter(bv => !isPracticed(bv))
  const dueReview = bookWords.filter(bv => isPracticed(bv) && isDue(bv))

  const scoredNew = newLearning
    .map(bv => ({ bv, score: scoreOf(bv, 'coverage') + (isCovered(bv) ? -500 : 800) }))
    .sort((a, b) => b.score - a.score)

  let selected = scoredNew.slice(0, count).map(s => s.bv)

  if (selected.length < count && dueReview.length > 0) {
    const taken = new Set(selected.map(bv => bv.wordId))
    const scoredDue = dueReview
      .filter(bv => !taken.has(bv.wordId))
      .map(bv => ({ bv, score: scoreOf(bv, 'review') }))
      .sort((a, b) => b.score - a.score)
    selected = [...selected, ...scoredDue.slice(0, count - selected.length).map(s => s.bv)]
  }

  if (selected.length < count) {
    const taken = new Set(selected.map(bv => bv.wordId))
    const scoredRest = bookWords
      .filter(bv => !taken.has(bv.wordId))
      .map(bv => ({ bv, score: scoreOf(bv, 'weak') }))
      .sort((a, b) => b.score - a.score)
    selected = [...selected, ...scoredRest.slice(0, count - selected.length).map(s => s.bv)]
  }
  return selected
}

export interface SmartCoverageCandidateArgs<T extends { wordId: string; sortOrder: number }> {
  userId: string
  bookWords: T[]
  statsMap: Map<string, WordStatEntry[]>
  aggregated: Map<string, AggregatedWordMastery>
  coveredSet: Set<string>
  isPracticed: (wordId: string) => boolean
  trainingType?: string
  dayKey: string
  now: Date
  remedialIds: Set<string>
  finishedIds: Set<string>
  eligibleRepeatIds: Set<string>
  /** 只保留 pickSmartQueue 可能选中的词；false 时跳过无统计的新词。不传则全部构建。 */
  prune?: { includeNew: boolean }
}

/** 智能模式候选：排除当天必做/已掌握词，带分数与到期/薄弱/最近错标记。 */
export function buildSmartCoverageCandidates<T extends { wordId: string; sortOrder: number }>(
  args: SmartCoverageCandidateArgs<T>
): SmartQueueCandidate[] {
  const {
    userId,
    bookWords,
    statsMap,
    aggregated,
    coveredSet,
    isPracticed,
    trainingType,
    dayKey,
    now,
    remedialIds,
    finishedIds,
    eligibleRepeatIds,
    prune
  } = args
  const candidates: SmartQueueCandidate[] = []
  for (const bv of bookWords) {
    if (prune && !prune.includeNew && !statsMap.has(bv.wordId)) continue
    if (remedialIds.has(bv.wordId) || finishedIds.has(bv.wordId)) continue
    const fsrs = smartFields(statsMap, bv.wordId, trainingType, now)
    const due = fsrs?.due != null && fsrs.due.getTime() <= now.getTime()
    const practiced = isPracticed(bv.wordId)
    const weak = due || eligibleRepeatIds.has(bv.wordId) || (fsrs ? getWeakReason(fsrs, now) != null : false)
    const recentWrong = fsrs?.recentLapse === true
    if (prune && (practiced ? !weak && !recentWrong : !prune.includeNew)) continue
    const mastery = aggregated.get(bv.wordId) ?? UNPRACTICED_MASTERY
    const inCycle = coveredSet.has(bv.wordId)
    candidates.push({
      id: bv.wordId,
      order: bv.sortOrder,
      score: computeSmartCoverageScore(
        userId,
        bv.wordId,
        statsMap,
        mastery,
        practiced,
        inCycle,
        trainingType,
        dayKey,
        now,
        fsrs
      ),
      isNew: !practiced,
      due,
      weak,
      recentWrong,
      lapses: fsrs?.lapses ?? 0
    })
  }
  return candidates
}

export interface BookProgressCounts {
  singleWordCount: number
  phraseCount: number
  practicedSingleWordCount: number
  practicedPhraseCount: number
  practicedCount: number
}

type ProgressLink = { wordId: string; word: { word: string } }
// 词表是静态的：短语集合跟随缓存的词表对象。
const phraseIndexes = new WeakMap<ProgressLink[], Set<string>>()

/** 统计一本词书的单词/短语数量与已练数量。aggregated 只需包含本书有统计的词。 */
export function summarizeBookProgress(
  vocabulary: ProgressLink[],
  aggregated: Map<string, AggregatedWordMastery>
): BookProgressCounts {
  let phrases = phraseIndexes.get(vocabulary)
  if (!phrases) {
    phrases = new Set(vocabulary.filter(bv => isPhraseWord(bv.word.word)).map(bv => bv.wordId))
    phraseIndexes.set(vocabulary, phrases)
  }
  let practicedCount = 0
  let practicedPhraseCount = 0
  for (const [wordId, mastery] of aggregated) {
    if (!mastery.practiced) continue
    practicedCount += 1
    if (phrases.has(wordId)) practicedPhraseCount += 1
  }
  return {
    singleWordCount: vocabulary.length - phrases.size,
    phraseCount: phrases.size,
    practicedSingleWordCount: practicedCount - practicedPhraseCount,
    practicedPhraseCount,
    practicedCount
  }
}
