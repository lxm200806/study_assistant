import prisma from '../prisma/client'
import { WORD_TYPES } from '../types'
import { addDaysToKey, todayKey } from '../utils/date-key'
import { formatBookWord } from '../utils/wordFormat'
import { isPhraseWord } from '../utils/word-kind'
import {
  aggregateBookWordStats,
  getMasteryStatus,
  practicedForType,
  UNPRACTICED_MASTERY,
  type WordStatEntry
} from './mastery-aggregate.service'
import { buildFsrsFieldsFromStat } from './review-engine.service'
import { pickSmartQueue, planDailyNew } from './smart-queue'
import { bookWordFilter, getBookByCode, getBookWordIndex } from './book.service'
import { loadQueueDaily } from './queue-settlement'
import { loadCurriculumUnits } from '../data/vocabulary/curriculum-units'
import { runStudyWrite } from '../prisma/tx'
import { nextDailyStudy } from './daily-study.service'
import { saveSettlementWrites } from './answer-store'
import {
  loadPendingSettlement,
  planSettlement,
  readAllowRepeat,
  sameDayRepeatRole,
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
import { Prisma } from '@prisma/client'
import { getEnglishDailyNewWordTargetForLearner } from './settings.service'
import { enqueueLearningProjectionRefresh } from './learning-projection.service'
import { loadLearningProjection } from './learning-projection.service'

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
  const wordCount = vocabulary.length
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
    wordCount,
    singleWordCount,
    phraseCount,
    practicedCount,
    practicedSingleWordCount,
    practicedPhraseCount,
    coverageRate: wordCount > 0 ? Math.round((practicedCount / wordCount) * 100) : 0,
    cycleRemaining: Math.max(0, wordCount - cyclePracticed),
    cyclePracticedCount: cyclePracticed
  }
}

export async function getBookProgress(userId: string, bookCode: string): Promise<BookProgressInfo> {
  const book = await getBookByCode(bookCode)
  if (!book) {
    throw new Error('Book not found')
  }
  enqueueLearningProjectionRefresh(userId, book.vocabulary.map(item => item.wordId))

  const { wordIds } = getBookWordIndex(book)
  const stats = await loadUserWordStats(userId, book.id, wordIds)
  const aggregated = aggregateBookWordStats([...stats.keys()], stats)
  const progress = await prisma.bookStudyProgress.findUnique({
    where: { learnerId_bookId: { learnerId: userId, bookId: book.id } }
  })
  return buildProgressInfo(bookCode, book.vocabulary, aggregated, progress)
}

async function loadUserWordStats(userId: string, bookId: string, wordIds: string[]): Promise<Map<string, WordStatEntry[]>> {
  const stats = await prisma.vocabularyStat.findMany({
    where: { learnerId: userId, ...bookWordFilter(bookId, wordIds), type: { in: WORD_TYPES } },
    select: {
      wordId: true, type: true, practiceCount: true, correctCount: true, lastPractice: true,
      due: true, stability: true, difficulty: true, reps: true, lapses: true, fsrsState: true,
      lastReview: true, recentLapse: true, learningSteps: true, scheduledDays: true
    }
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
  const excludeIds = (opts?.excludeIds || []).filter(Boolean).slice(0, 2_000)
  const excludeSet = new Set(excludeIds)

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

  const { wordIds, byId } = getBookWordIndex(book)
  const topicWords = topic
    ? bookWordsAll.filter(bv => bv.word.topic === topic)
    : bookWordsAll
  const now = new Date()
  const scope = topic ? new Set(topicWords.map(bv => bv.wordId)) : byId
  // Smart mode needs today's rows for same-day remediation. Other modes only
  // need pending settlement; avoiding today's full-row scan keeps the common
  // coverage path cheap under concurrent learners.
  const [skipMarks, todayOverview, progress, projectionRows] = await Promise.all([
    topicWords.length
      ? prisma.learnerWordMark.findMany({
          where: {
            learnerId: userId,
            ...bookWordFilter(book.id, topic ? topicWords.map(word => word.wordId) : wordIds),
            skipMastered: true
          },
          select: { wordId: true }
        })
      : Promise.resolve([]),
    mode === 'smart'
      ? loadQueueDaily(
          userId,
          'session_lazy',
          { has: scope.has.bind(scope), ids: topic ? topicWords.map(word => word.wordId) : wordIds },
          trainingType as DailyReviewSkill | undefined,
          now,
          true
        )
      : loadQueueDaily(
          userId,
          'session_lazy',
          { has: scope.has.bind(scope), ids: topic ? topicWords.map(word => word.wordId) : wordIds },
          trainingType as DailyReviewSkill | undefined,
          now,
          false
        ),
    prisma.bookStudyProgress.findUnique({
      where: { learnerId_bookId: { learnerId: userId, bookId: book.id } },
      select: { practicedWordIds: true }
    }),
    loadLearningProjection(userId, wordIds)
  ])
  // Screening marks known words as skipMastered; never schedule them again in
  // smart/coverage/weak/review queues.
  const skippedWordIds = new Set(skipMarks.map(mark => mark.wordId))
  const bookWords = skipMarks.length ? topicWords.filter(bv => !skippedWordIds.has(bv.wordId)) : topicWords
  const projectionById = new Map(projectionRows.map(row => [row.wordId, row]))
  const projectionReady = projectionRows.length === wordIds.length
  const projectionDailyRows = todayOverview.rows.filter(row => !skippedWordIds.has(row.wordId))
  const projectionSameDayIds = new Set(projectionDailyRows.map(row => row.wordId))
  const queueBookWords = projectionReady && mode === 'smart'
    ? bookWords.filter(bv => {
        const row = projectionById.get(bv.wordId)
        if (!row) return true
        const practicedForLane = trainingType ? row.practiceTypes.includes(trainingType) : row.practiced
        const due = row.dueAt != null && row.dueAt.getTime() <= now.getTime()
        return !practicedForLane || row.weak || due || projectionSameDayIds.has(bv.wordId)
      })
    : bookWords
  const statWordIds = projectionReady && mode === 'smart'
    ? [...new Set(queueBookWords.map(bv => bv.wordId))]
    : wordIds
  const loadedStats = await loadUserWordStats(userId, book.id, statWordIds)
  // Refresh only words actually settled by the lazy pass, rather than reading
  // VocabularyStat for the entire book a second time.
  const statsMap = loadedStats
  if (projectionReady && mode === 'smart') {
    for (const row of projectionRows) {
      if (!row.practiced || statsMap.has(row.wordId)) continue
      const types = row.practiceTypes.length > 0 ? row.practiceTypes : ['reading']
      statsMap.set(row.wordId, types.map(rawType => ({
        wordId: row.wordId,
        type: (rawType === 'listening' || rawType === 'speaking' || rawType === 'reading' || rawType === 'writing'
          ? rawType
          : 'writing') as WordStatEntry['type'],
        practiceCount: 1,
        correctCount: 1,
        mastery: Math.max(1, Math.round(row.score / 25)),
        lastPractice: null,
        due: row.dueAt,
        lastReview: null,
        recentLapse: false
      })))
    }
  }
  if (todayOverview.settled && todayOverview.settledWordIds?.length) {
    const settledIds = new Set(todayOverview.settledWordIds)
    const refreshed = await loadUserWordStats(userId, book.id, todayOverview.settledWordIds)
    for (const wordId of settledIds) {
      if (refreshed.has(wordId)) statsMap.set(wordId, refreshed.get(wordId)!)
      else statsMap.delete(wordId)
    }
  }
  // 没有统计的词不建聚合对象，按未练习处理。
  const aggregated = aggregateBookWordStats([...statsMap.keys()], statsMap)

  const practicedByType = (wordId: string) =>
    practicedForType(statsMap.get(wordId) ?? [], trainingType)
  // 全局已练（同一技能）= 跨书已学过，覆盖/新学时视同本轮已勾选
  const coveredSet = buildCoveredSet(progress?.practicedWordIds ?? [], aggregated, practicedByType)
  // 进度按整书计算；主题和跳过标记只影响候选，不再为进度重查一次整书统计。
  const progressInfo = buildProgressInfo(bookCode, bookWordsAll, aggregated, progress)

  if (mode === 'smart') {
    const dailyNewTarget = await getEnglishDailyNewWordTargetForLearner(userId)
    const dayKey = todayKey(now)
    // 答错：下一组必须再出现。熟悉且答对：当天不再出现。
    // 不熟悉但答对：可以再出现，不占必须名额。
    const dailyRows = todayOverview.rows.filter(row => !skippedWordIds.has(row.wordId))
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

    // 复习词最多约占一组的七成；没有到期或不稳的词时，整组都是新词（受每日上限约束）。
    const remaining = Math.max(0, count - remedialWords.length)
    const newPlan = {
      count: remaining,
      learnedToday: todayOverview.newWordsToday,
      extraNew: opts?.extraNew,
      dailyTarget: dailyNewTarget
    }
    const candidates = buildSmartCoverageCandidates({
      prune: { includeNew: planDailyNew([], newPlan).dailyNewRemaining > 0 },
      userId,
      bookWords: queueBookWords,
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
    const { dailyNewRemaining } = planDailyNew([], newPlan)
    const newLimitReached = planDailyNew([{ isNew: true }], newPlan).newLimitReached &&
      queueBookWords.some(bv => !remedialIds.has(bv.wordId) && !finishedIds.has(bv.wordId) && !practicedByType(bv.wordId))
    const selectedIds = remaining
      ? pickSmartQueue(candidates, { count: remaining, dailyNewRemaining })
      : []
    const selected = [
      ...remedialWords,
      ...selectedIds
        .map(id => byId.get(id))
        .filter((bv): bv is (typeof bookWords)[number] => !!bv)
    ].slice(0, count)
    const selectedHasNew = selected.some(bv => !practicedByType(bv.wordId))
    const todayStatus = todayOverview.newWordsToday >= dailyNewTarget
      ? 'today_goal_completed'
      : selected.length === 0
        ? 'today_complete'
        : selectedHasNew
          ? 'continue_new_words'
          : 'priority_review'

    return {
      words: selected.map(bv => ({
        ...formatBookWord(bv, { seed: `${userId}:${bv.wordId}:${dayKey}`, rotate: true }),
        practiced: practicedByType(bv.wordId)
      })),
      progress: progressInfo,
      mode,
      newLimitReached,
      todayNewWords: todayOverview.newWordsToday,
      dailyNewTarget,
      todayStatus
    }
  }

  const scoreOf = (bv: (typeof bookWords)[number], scoreMode: SessionMode) =>
    computeCoverageScore(
      bv.wordId,
      statsMap,
      aggregated.get(bv.wordId) ?? UNPRACTICED_MASTERY,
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

  return {
    words: selectedBookWords.map(bv => formatBookWord(bv, { seed: `${userId}:${bv.wordId}:${todayKey(now)}`, rotate: true })),
    progress: progressInfo,
    mode
  }
}

/** 合并已练词，并计算本次真正新增的覆盖数。 */
function applyPracticedWords(practiced: string[], uniqueWordIds: string[], bookWordCount: number) {
  const previous = new Set(practiced)
  const newWordIds = uniqueWordIds.filter(id => !previous.has(id))
  const merged = [...new Set([...practiced, ...uniqueWordIds])]
  const cycleReset = merged.length >= bookWordCount
  return { newlyCovered: newWordIds.length, newWordIds, cycleReset, next: cycleReset ? uniqueWordIds : merged }
}

type StudyLogRow = { date: string; wordCount: number; phraseCount: number; streak: number }

/**
 * 完成一次词汇练习会话：
 * - 结算、已练词合并与当日学习量在同一事务内一次读出、一次写入，避免并发覆盖；
 * - 当日学习量只累加本次真正新增的词，重复提交同一批词不再重复计数。
 */
export async function completeBookSession(userId: string, bookCode: string, wordIds: string[]) {
  // 书的 id 与词表长度（判断是否完成一轮）都从进程内缓存的词书拿，不在事务里再查。
  const book = await getBookByCode(bookCode)
  if (!book) throw new Error('Book not found')
  enqueueLearningProjectionRefresh(userId, book.vocabulary.map(item => item.wordId))
  const { byId } = getBookWordIndex(book)
  const uniqueWordIds = [...new Set(wordIds)]
  const phraseIds = new Set(uniqueWordIds.filter(id => byId.has(id) && isPhraseWord(byId.get(id)!.word.word)))
  const outside = uniqueWordIds.filter(id => !byId.has(id))
  if (outside.length) {
    const rows = await prisma.vocabulary.findMany({ where: { id: { in: outside } }, select: { id: true, word: true } })
    for (const row of rows) if (isPhraseWord(row.word)) phraseIds.add(row.id)
  }

  return runStudyWrite('complete', async tx => {
    const now = new Date()
    const today = todayKey(now)
    const yesterday = addDaysToKey(today, -1)
    // 会话结束是 Review 词当天最后一次结算机会：把已改对/已完成的词各落一次 FSRS。
    const snapshot = await loadPendingSettlement<{ practiced: string[] | null; logs: StudyLogRow[] | null }>(
      tx, userId, { wordIds: uniqueWordIds }, today, Prisma.sql`,
      (SELECT to_json(practiced_word_ids) FROM zy_usr_book_study_progress
        WHERE learner_id = ${userId} AND book_id = ${book.id}) AS practiced,
      (SELECT json_agg(l) FROM (
        SELECT date, word_count AS "wordCount", phrase_count AS "phraseCount", streak FROM zy_log_daily_study_log
        WHERE learner_id = ${userId} AND date IN (${today}, ${yesterday})
      ) l) AS logs`
    )
    const { writes } = planSettlement(userId, snapshot, {}, now)
    const { newlyCovered, newWordIds, cycleReset, next } =
      applyPracticedWords(snapshot.extra.practiced ?? [], uniqueWordIds, book.vocabulary.length)
    const extra = [Prisma.sql`
      INSERT INTO zy_usr_book_study_progress (learner_id, book_id, cycle_started_at, practiced_word_ids)
      VALUES (${userId}, ${book.id}, ${now}, ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(next)}::jsonb)))
      ON CONFLICT (learner_id, book_id) DO UPDATE SET practiced_word_ids = EXCLUDED.practiced_word_ids
        ${cycleReset ? Prisma.sql`, cycle_started_at = EXCLUDED.cycle_started_at` : Prisma.empty}`]

    if (newlyCovered === 0) {
      await saveSettlementWrites(tx, userId, now, writes, extra)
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

    const newlyCoveredPhrases = newWordIds.filter(id => phraseIds.has(id)).length
    const newlyCoveredWords = newlyCovered - newlyCoveredPhrases
    const logOn = (date: string) => snapshot.extra.logs?.find(row => row.date === date)
    const log = nextDailyStudy(logOn(today), logOn(yesterday), newlyCoveredWords, newlyCoveredPhrases)
    extra.push(Prisma.sql`
      INSERT INTO zy_log_daily_study_log (learner_id, date, word_count, phrase_count, streak, created_at)
      VALUES (${userId}, ${today}, ${log.wordCount}, ${log.phraseCount}, ${log.streak}, ${now})
      ON CONFLICT (learner_id, date) DO UPDATE SET
        word_count = EXCLUDED.word_count, phrase_count = EXCLUDED.phrase_count, streak = EXCLUDED.streak`)
    await saveSettlementWrites(tx, userId, now, writes, extra)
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
  }, userId)
}

export { getMasteryStatus }
