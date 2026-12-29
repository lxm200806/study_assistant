import prisma from '../prisma/client'
import { WORD_TYPES } from '../types'
import { todayKey } from '../utils/date-key'
import { formatBookWord } from '../utils/wordFormat'
import { isPhraseWord } from '../utils/word-kind'
import {
  aggregateBookWordStats,
  getMasteryStatus,
  practicedForType,
  type WordStatEntry
} from './mastery-aggregate.service'
import { buildFsrsFieldsFromStat } from './review-engine.service'
import { pickSmartQueue, planDailyNew } from './smart-queue'
import { getBookByCode } from './book.service'
import { loadCurriculumUnits } from '../data/vocabulary/curriculum-units'
import { runSerializable } from '../prisma/tx'
import { recordDailyStudyInTx } from './daily-study.service'
import {
  hasPendingDailySettlement,
  loadTodayDailyOverview,
  readAllowRepeat,
  sameDayRepeatRole,
  settleDailyReviewsInTx,
  settlePendingDailyReviews,
  type DailyReviewSkill
} from './daily-review.service'
import {
  buildCoveredSet,
  buildSmartCoverageCandidates,
  computeCoverageScore,
  getTypeStat,
  normalizeUnitId,
  pickCoverageWords,
  pickReviewWords,
  pickWeakWords,
  resolveUnitBookWords,
  summarizeBookProgress,
  type SessionMode
} from './coverage-logic'
import type { Prisma } from '@prisma/client'

export type { SessionMode } from './coverage-logic'

export interface BookProgressInfo {
  bookCode: string
  /** 总条目数（单词 + 短语）。 */
  wordCount: number
  singleWordCount: number
  phraseCount: number
  practicedCount: number
  practicedSingleWordCount: number
  practicedPhraseCount: number
  coverageRate: number
  cycleRemaining: number
  cyclePracticedCount: number
}

function buildProgressInfo(
  bookCode: string,
  vocabulary: Array<{ wordId: string; word: { word: string } }>,
  aggregated: ReturnType<typeof aggregateBookWordStats>,
  progress: { practicedWordIds: string[] } | null
): BookProgressInfo {
  const wordIds = vocabulary.map(bv => bv.wordId)
  const {
    singleWordCount,
    phraseCount,
    practicedCount,
    practicedSingleWordCount,
    practicedPhraseCount
  } = summarizeBookProgress(vocabulary, aggregated)
  const cycleSet = new Set(progress?.practicedWordIds || [])
  // 全局已练过的词视为本书也已覆盖，避免 KET→PET 重复「新学」
  for (const [wordId, mastery] of aggregated) {
    if (mastery.practiced) cycleSet.add(wordId)
  }
  const cyclePracticed = cycleSet.size

  return {
    bookCode,
    wordCount: wordIds.length,
    singleWordCount,
    phraseCount,
    practicedCount,
    practicedSingleWordCount,
    practicedPhraseCount,
    coverageRate: wordIds.length > 0 ? Math.round((practicedCount / wordIds.length) * 100) : 0,
    cycleRemaining: Math.max(0, wordIds.length - cyclePracticed),
    cyclePracticedCount: cyclePracticed
  }
}

export async function getBookProgress(userId: string, bookCode: string): Promise<BookProgressInfo> {
  const book = await getBookByCode(bookCode)
  if (!book) {
    throw new Error('Book not found')
  }

  const wordIds = book.vocabulary.map(bv => bv.wordId)
  const stats = await loadUserWordStats(userId, wordIds)
  const aggregated = aggregateBookWordStats(wordIds, stats)
  const progress = await prisma.bookStudyProgress.findUnique({
    where: { learnerId_bookId: { learnerId: userId, bookId: book.id } }
  })
  return buildProgressInfo(bookCode, book.vocabulary, aggregated, progress)
}

async function loadUserWordStats(userId: string, wordIds: string[]): Promise<Map<string, WordStatEntry[]>> {
  const stats = await prisma.vocabularyStat.findMany({
    where: { learnerId: userId, wordId: { in: wordIds }, type: { in: WORD_TYPES } }
  })

  const map = new Map<string, WordStatEntry[]>()
  for (const stat of stats) {
    const list = map.get(stat.wordId) || []
    // 记忆保持率随时间下降，按现在算，不用上次复习时存下的值。
    const current = buildFsrsFieldsFromStat(stat)
    list.push({
      wordId: stat.wordId,
      type: stat.type as WordStatEntry['type'],
      practiceCount: stat.practiceCount,
      correctCount: stat.correctCount,
      mastery: current.mastery,
      lastPractice: stat.lastPractice,
      due: stat.due,
      stability: stat.stability,
      difficulty: stat.difficulty,
      reps: stat.reps,
      lapses: stat.lapses,
      fsrsState: stat.fsrsState,
      lastReview: stat.lastReview,
      retrievability: current.retrievability,
      recentLapse: stat.recentLapse
    })
    map.set(stat.wordId, list)
  }
  return map
}

export async function getSessionWords(
  userId: string,
  bookCode: string,
  count: number,
  mode: SessionMode = 'coverage',
  trainingType?: string,
  topic?: string,
  opts?: { unitId?: string; excludeIds?: string[]; extraNew?: boolean }
) {
  if ((mode as string) === 'random') {
    mode = 'smart'
  }
  const book = await getBookByCode(bookCode)
  if (!book) {
    throw new Error('Book not found')
  }

  // 缓存里的词表已按 sortOrder 升序，直接用，不再每次整本复制排序。
  const bookWordsAll = book.vocabulary
  const unitId = (opts?.unitId || '').trim()
  const excludeSet = new Set((opts?.excludeIds || []).filter(Boolean))

  // 单元顺序学：与记忆曲线队列分开，按教材单元词序切片
  if (mode === 'unit') {
    if (!unitId) {
      throw new Error('UNIT_REQUIRED')
    }
    const uid = normalizeUnitId(unitId)
    const unitWords = resolveUnitBookWords(bookCode, bookWordsAll, uid)
    const remaining = unitWords.filter(bv => !excludeSet.has(bv.wordId))
    const selected = remaining.slice(0, Math.max(1, count))
    const progressInfo = await getBookProgress(userId, bookCode)
    const now = new Date()

    const unitIds = loadCurriculumUnits(bookCode).map(u => normalizeUnitId(u.id)).filter(Boolean)
    const idx = unitIds.indexOf(uid)
    const nextUnitId = idx >= 0 && idx < unitIds.length - 1 ? unitIds[idx + 1] : null
    return {
      words: selected.map(bv =>
        formatBookWord(bv, { seed: `${userId}:${bv.wordId}:${todayKey(now)}`, rotate: true })
      ),
      progress: progressInfo,
      mode: 'unit' as SessionMode,
      unit: {
        id: uid,
        total: unitWords.length,
        remainingAfter: Math.max(0, remaining.length - selected.length),
        complete: selected.length === 0,
        nextUnitId
      }
    }
  }

  const topicWords = topic
    ? bookWordsAll.filter(bv => bv.word.topic === topic)
    : bookWordsAll
  const now = new Date()
  const settleOptions = {
    // 包含已跳过的词，避免它们的待结算行一直悬着。
    wordIds: topicWords.map(bv => bv.wordId),
    includeToday: true,
    settleOnlyFinished: true,
    now
  }
  // 第 1 轮并行：skipMastered 标记 + 每日结算只读预检（都只读，互不依赖）。
  const [skipMarks, pendingSettle] = await Promise.all([
    topicWords.length
      ? prisma.learnerWordMark.findMany({
          where: {
            learnerId: userId,
            wordId: { in: settleOptions.wordIds },
            skipMastered: true
          },
          select: { wordId: true }
        })
      : Promise.resolve([]),
    hasPendingDailySettlement(userId, settleOptions)
  ])
  // Screening marks known words as skipMastered; never schedule them again in
  // smart/coverage/weak/review queues.
  const skippedWordIds = new Set(skipMarks.map(mark => mark.wordId))
  const bookWords = topicWords.filter(bv => !skippedWordIds.has(bv.wordId))
  const wordIds = bookWords.map(bv => bv.wordId)
  // 有待结算行时先把已完成/之前未结算的每日聚合落成 FSRS，再用最新状态选词。
  if (pendingSettle) {
    await settlePendingDailyReviews(userId, { ...settleOptions, maxTxAttempts: 2 })
  }
  // 第 2 轮并行：本书词统计 + 学习进度 + 今日复习汇总（都依赖结算完成后的最新状态）。
  const [statsMap, foundProgress, todayOverview] = await Promise.all([
    loadUserWordStats(userId, wordIds),
    prisma.bookStudyProgress.findUnique({
      where: { learnerId_bookId: { learnerId: userId, bookId: book.id } }
    }),
    mode === 'smart'
      ? loadTodayDailyOverview(
          userId,
          trainingType as DailyReviewSkill | undefined,
          trainingType ? wordIds : [],
          now
        )
      : Promise.resolve(null)
  ])
  const aggregated = aggregateBookWordStats(wordIds, statsMap)

  let progress = foundProgress
  if (!progress) {
    progress = await prisma.bookStudyProgress.create({
      data: { learnerId: userId, bookId: book.id, practicedWordIds: [] }
    })
  }

  const practicedByType = (wordId: string) =>
    practicedForType(statsMap.get(wordId) ?? [], trainingType)
  // 全局已练（同一技能）= 跨书已学过，覆盖/新学时视同本轮已勾选
  const coveredSet = buildCoveredSet(progress.practicedWordIds, aggregated, practicedByType)
  // 没有主题过滤、也没有筛选跳过的词时，整本词表已在内存里，进度直接用上面的
  // stats/aggregated 算，不再整本重查一遍统计。
  const cachedProgressInfo =
    !topic && skippedWordIds.size === 0
      ? buildProgressInfo(bookCode, bookWordsAll, aggregated, progress)
      : null
  const loadProgressInfo = () => cachedProgressInfo ?? getBookProgress(userId, bookCode)

  if (mode === 'smart') {
    const dayKey = todayKey(now)
    const byId = new Map(bookWords.map(bv => [bv.wordId, bv]))
    // 答错：下一组必须再出现。熟悉且答对：当天不再出现。
    // 不熟悉但答对：可以再出现，不占必须名额。
    const dailyRows = todayOverview?.rows ?? []
    const repeatRole = (row: (typeof dailyRows)[number]) =>
      sameDayRepeatRole(row.lastCorrect, readAllowRepeat(row.modeStats))
    const remedialWords = dailyRows
      .filter(row => repeatRole(row) === 'must')
      .map(row => byId.get(row.wordId))
      .filter((bv): bv is (typeof bookWords)[number] => !!bv)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .slice(0, count)
    const remedialIds = new Set(remedialWords.map(bv => bv.wordId))
    const finishedIds = new Set(
      dailyRows.filter(row => repeatRole(row) === 'exclude').map(row => row.wordId)
    )
    const eligibleRepeatIds = new Set(
      dailyRows.filter(row => repeatRole(row) === 'eligible').map(row => row.wordId)
    )

    const candidates = buildSmartCoverageCandidates({
      userId,
      bookWords,
      statsMap,
      aggregated,
      coveredSet,
      isPracticed: practicedByType,
      trainingType,
      dayKey,
      now,
      remedialIds,
      finishedIds,
      eligibleRepeatIds
    })
    // 复习词最多约占一组的七成；没有到期或不稳的词时，整组都是新词（受每日上限约束）。
    const remaining = Math.max(0, count - remedialWords.length)
    const { dailyNewRemaining, newLimitReached } = planDailyNew(candidates, {
      count: remaining,
      learnedToday: todayOverview?.newWordsToday ?? 0,
      extraNew: opts?.extraNew
    })
    const selectedIds = remaining
      ? pickSmartQueue(candidates, { count: remaining, dailyNewRemaining })
      : []
    const selected = [
      ...remedialWords,
      ...selectedIds
        .map(id => byId.get(id))
        .filter((bv): bv is (typeof bookWords)[number] => !!bv)
    ].slice(0, count)

    const progressInfo = await loadProgressInfo()
    return {
      words: selected.map(bv => ({
        ...formatBookWord(bv, { seed: `${userId}:${bv.wordId}:${todayKey(now)}`, rotate: true }),
        practiced: practicedByType(bv.wordId)
      })),
      progress: progressInfo,
      mode,
      newLimitReached
    }
  }

  const scoreOf = (bv: (typeof bookWords)[number], scoreMode: SessionMode) =>
    computeCoverageScore(
      bv.wordId,
      statsMap,
      aggregated.get(bv.wordId)!,
      coveredSet.has(bv.wordId),
      scoreMode,
      trainingType,
      now
    )
  const isDueWord = (bv: (typeof bookWords)[number]) => {
    const typeStat = getTypeStat(statsMap, bv.wordId, trainingType)
    return typeStat?.due != null && typeStat.due.getTime() <= now.getTime()
  }

  if (mode === 'review') {
    const selectedBookWords = pickReviewWords({
      bookWords,
      count,
      isDue: isDueWord,
      isPracticed: bv => practicedByType(bv.wordId),
      scoreOf
    })

    const progressInfo = await loadProgressInfo()
    return {
      words: selectedBookWords.map(bv => formatBookWord(bv, { seed: `${userId}:${bv.wordId}:${todayKey(now)}`, rotate: true })),
      progress: progressInfo,
      mode
    }
  }

  // weak：先按薄弱度练已学词；没有已学词或数量不足时，才补新词。
  if (mode === 'weak') {
    const selectedBookWords = pickWeakWords({
      bookWords,
      count,
      isPracticed: bv => practicedByType(bv.wordId),
      isCovered: bv => coveredSet.has(bv.wordId),
      scoreOf
    })

    const progressInfo = await loadProgressInfo()
    return {
      words: selectedBookWords.map(bv => formatBookWord(bv, { seed: `${userId}:${bv.wordId}:${todayKey(now)}`, rotate: true })),
      progress: progressInfo,
      mode
    }
  }

  // coverage：新学只抽「全局未练」；缺口再用到期复习补，避免 KET 词在 PET 当生词
  const selectedBookWords = pickCoverageWords({
    bookWords,
    count,
    isPracticed: bv => practicedByType(bv.wordId),
    isDue: isDueWord,
    isCovered: bv => coveredSet.has(bv.wordId),
    scoreOf
  })

  const progressInfo = await loadProgressInfo()

  return {
    words: selectedBookWords.map(bv => formatBookWord(bv, { seed: `${userId}:${bv.wordId}:${todayKey(now)}`, rotate: true })),
    progress: progressInfo,
    mode
  }
}

interface AppliedPractice {
  newlyCovered: number
  newWordIds: string[]
  cycleReset: boolean
}

/** 在事务内合并已练词，并计算本次真正新增的覆盖数。 */
async function applyPracticedWords(
  tx: Prisma.TransactionClient,
  userId: string,
  bookId: string,
  wordIds: string[],
  bookWordCount: number
): Promise<AppliedPractice> {
  const uniqueWordIds = [...new Set(wordIds)]
  const progress = await tx.bookStudyProgress.findUnique({
    where: { learnerId_bookId: { learnerId: userId, bookId } }
  })
  const previous = new Set(progress?.practicedWordIds || [])
  const newWordIds = uniqueWordIds.filter(id => !previous.has(id))
  const newlyCovered = newWordIds.length

  if (!progress) {
    await tx.bookStudyProgress.create({
      data: { learnerId: userId, bookId, practicedWordIds: uniqueWordIds }
    })
    return { newlyCovered, newWordIds, cycleReset: false }
  }

  const merged = [...new Set([...progress.practicedWordIds, ...uniqueWordIds])]

  if (merged.length >= bookWordCount) {
    await tx.bookStudyProgress.update({
      where: {
        learnerId_bookId: { learnerId: progress.learnerId, bookId: progress.bookId }
      },
      data: {
        practicedWordIds: uniqueWordIds,
        cycleStartedAt: new Date()
      }
    })
    return { newlyCovered, newWordIds, cycleReset: true }
  }

  await tx.bookStudyProgress.update({
    where: {
      learnerId_bookId: { learnerId: progress.learnerId, bookId: progress.bookId }
    },
    data: { practicedWordIds: merged }
  })
  return { newlyCovered, newWordIds, cycleReset: false }
}

/**
 * 完成一次词汇练习会话：
 * - 已练词合并与当日学习量写入在同一事务内完成，避免并发覆盖；
 * - 当日学习量只累加本次真正新增的词，重复提交同一批词不再重复计数。
 */
export async function completeBookSession(userId: string, bookCode: string, wordIds: string[]) {
  // 书的 id 与词表长度（判断是否完成一轮）都从进程内缓存的词书拿，不在事务里再查。
  const book = await getBookByCode(bookCode)
  if (!book) throw new Error('Book not found')
  const phraseByWordId = new Map(
    book.vocabulary.map(bv => [bv.wordId, isPhraseWord(bv.word.word)] as const)
  )

  return runSerializable(async tx => {
    // 会话结束是 Review 词当天最后一次结算机会：把已改对/已完成的词各落一次 FSRS。
    await settleDailyReviewsInTx(tx, userId, {
      wordIds,
      includeToday: true,
      settleOnlyFinished: true
    })

    const { newlyCovered, newWordIds, cycleReset } = await applyPracticedWords(
      tx,
      userId,
      book.id,
      wordIds,
      book.vocabulary.length
    )

    if (newlyCovered === 0) {
      return {
        newlyCovered,
        newlyCoveredWords: 0,
        newlyCoveredPhrases: 0,
        newWordIds,
        cycleReset,
        dailyWordCount: null,
        dailyPhraseCount: null,
        streak: null
      }
    }

    let newlyCoveredPhrases: number
    if (newWordIds.length && newWordIds.every(id => phraseByWordId.has(id))) {
      // 全部词都在缓存的词表里：直接判断单词/短语，不再回库查 vocabulary。
      newlyCoveredPhrases = newWordIds.filter(id => phraseByWordId.get(id)).length
    } else {
      const newRows = newWordIds.length
        ? await tx.vocabulary.findMany({
            where: { id: { in: newWordIds } },
            select: { id: true, word: true }
          })
        : []
      const phraseIds = new Set(newRows.filter(row => isPhraseWord(row.word)).map(row => row.id))
      newlyCoveredPhrases = newWordIds.filter(id => phraseIds.has(id)).length
    }
    const newlyCoveredWords = newlyCovered - newlyCoveredPhrases

    const log = await recordDailyStudyInTx(tx, userId, newlyCoveredWords, newlyCoveredPhrases)
    return {
      newlyCovered,
      newlyCoveredWords,
      newlyCoveredPhrases,
      newWordIds,
      cycleReset,
      dailyWordCount: log.wordCount,
      dailyPhraseCount: log.phraseCount,
      streak: log.streak
    }
  })
}

export { getMasteryStatus }
