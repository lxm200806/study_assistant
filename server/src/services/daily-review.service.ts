import { Prisma, type DailyWordReview, type TypingModeStat, type VocabularyStat } from '@prisma/client'
import { Rating, type Grade } from 'ts-fsrs'
import prisma from '../prisma/client'
import { isRetryableTxError, runSerializable } from '../prisma/tx'
import type { SettlementOperation } from '../prisma/tx-metrics'
import { todayKey } from '../utils/date-key'
import {
  buildFsrsFieldsFromStat,
  fsrsWriteFields,
  processPracticeWithRating,
  settlementTime,
  type FsrsStatFields,
  type VocabularyStatInput
} from './review-engine.service'
import { gradeDailyReview } from './screening-logic'
import { TYPING_MODE_ORDER } from './typing-logic'
import { normalizeModeStats, withScoredModes, type ModeAttempt, type ModeStats } from './mode-stats'
import { nextDailyScore } from './word-score'
import { applyScoreForDailyRows, type SettlementState } from './word-score.service'
import {
  anyWord, loadAnswerSnapshot, loadSettlementSnapshot, saveAnswerSnapshot, saveSettlementWrites,
  type SettlementWrites
} from './answer-store'
import { buildWordScoreRefreshSnapshot } from './word-score-logic'

export type { ModeAttempt, ModeStats }

/** 认读类技能沿用 VocabularyStat.type；拼读固定为 typing。 */
export type DailyReviewSkill =
  | 'reading'
  | 'listening'
  | 'speaking'
  | 'writing'
  | 'typing'

export interface RecordDailyReviewParams {
  learnerId: string
  wordId: string
  skill: DailyReviewSkill
  isCorrect: boolean
  /** 当天第一次作答前是否已有该技能的练习记录。 */
  hadPriorPractice: boolean
  /** 拼读模式；认读类不传。 */
  mode?: string
  /**
   * 认读自评「不熟悉」且答对、或筛选先错后对时为 true：当天可以再出现，但不强制。
   * 不传则保持原标记。答错的「必须再出现」由 lastCorrect 决定，不靠这个标记。
   */
  allowRepeat?: boolean
  /** 当天第一次是否做对。不传则与 isCorrect 相同。 */
  firstTryCorrect?: boolean
  now?: Date
}

const ALLOW_REPEAT_KEY = '__allowRepeat'
/** 全天全对且答对遍数达到该值时，结算评级由 Good 升级 Easy（间隔拉长，见 03-word-score.md §7.4）。 */
const EASY_SETTLE_MIN_CORRECT = 3

export function readAllowRepeat(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  return (raw as Record<string, unknown>)[ALLOW_REPEAT_KEY] === true
}

export function withAllowRepeat(raw: unknown, allow: boolean): Prisma.InputJsonValue {
  const base: Record<string, unknown> =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {}
  if (allow) base[ALLOW_REPEAT_KEY] = true
  else delete base[ALLOW_REPEAT_KEY]
  return base as Prisma.InputJsonValue
}

/** 答错必须再出现；熟悉且答对排除；不熟悉但答对可以再出现。 */
export function sameDayRepeatRole(
  lastCorrect: boolean,
  allowRepeat: boolean
): 'must' | 'eligible' | 'exclude' {
  if (!lastCorrect) return 'must'
  return allowRepeat ? 'eligible' : 'exclude'
}

export interface SettleDailyReviewsOptions {
  skill?: DailyReviewSkill
  wordIds?: string[]
  /** false 时只结算今天以前的行。 */
  includeToday?: boolean
  /** true 时今天尚未改对的行留到当天补救，隔天再按 Again 结算。 */
  settleOnlyFinished?: boolean
  now?: Date
  /** 内部：Serializable 事务冲突重试次数；惰性取词路径少试几次，失败直接跳过。 */
  maxTxAttempts?: number
  /** 后台只能补新词的认读类分数，且不处理队列预检之后又作答的行。 */
  scoreOnly?: Array<Pick<DailyWordReview, 'wordId' | 'date' | 'skill' | 'updatedAt'>>
}

export { normalizeModeStats }

function mergeModeStats(
  raw: Prisma.JsonValue | null | undefined,
  mode: string,
  isCorrect: boolean
): Prisma.InputJsonValue {
  const stats = normalizeModeStats(raw)
  const current = stats[mode] ?? { attempts: 0, correct: 0 }
  stats[mode] = {
    attempts: current.attempts + 1,
    correct: current.correct + (isCorrect ? 1 : 0)
  }
  // 保留同一字段里的标记（认读已记分、已记分的方式）。
  const flags = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  return { ...flags, ...stats } as unknown as Prisma.InputJsonValue
}

function nextDailyAttempt(
  params: RecordDailyReviewParams,
  existing: DailyWordReview | undefined,
  now: Date,
  date: string
): DailyWordReview {
  const modeStats =
    params.mode || params.allowRepeat !== undefined
      ? withAllowRepeat(
          params.mode
            ? mergeModeStats(existing?.modeStats, params.mode, params.isCorrect)
            : existing?.modeStats,
          params.allowRepeat === true
        )
      : undefined

  if (existing) {
    // 当天记过分后又换了一种拼读方式：重新打开记分，只给新方式记。
    const earlierModes = Object.keys(normalizeModeStats(existing.modeStats))
    const reopen = params.mode != null && existing.scoreSettledAt != null && !earlierModes.includes(params.mode)
    return {
      ...existing,
      attempts: existing.attempts + 1,
      correctCount: existing.correctCount + Number(params.isCorrect),
      lastCorrect: params.isCorrect,
      dailyScore: nextDailyScore(existing.dailyScore, params.isCorrect, existing.correctCount),
      updatedAt: now,
      modeStats: (reopen ? withScoredModes(modeStats, earlierModes) : modeStats ?? existing.modeStats) as Prisma.JsonValue,
      scoreSettledAt: reopen ? null : existing.scoreSettledAt
    }
  }
  return {
    learnerId: params.learnerId,
    wordId: params.wordId,
    skill: params.skill,
    date,
    attempts: 1,
    correctCount: Number(params.isCorrect),
    firstTryCorrect: params.firstTryCorrect ?? params.isCorrect,
    lastCorrect: params.isCorrect,
    dailyScore: nextDailyScore(0, params.isCorrect, 0),
    wasReview: params.hadPriorPractice,
    createdAt: now,
    updatedAt: now,
    modeStats: (modeStats ?? {}) as Prisma.JsonValue,
    settledAt: null,
    scoreSettledAt: null
  }
}

/**
 * 记录一次作答。必须在调用方的 Serializable 事务内执行：
 * 同一词的每日行是「是否延迟 FSRS」和当天队列去重的唯一依据。
 */
export async function recordDailyReviewAttemptInTx(
  tx: Prisma.TransactionClient,
  params: RecordDailyReviewParams
): Promise<DailyWordReview> {
  const now = params.now ?? new Date()
  const snapshot = await loadAnswerSnapshot(tx, params.learnerId, params.wordId, todayKey(now), false)
  return recordDailyReviewAttemptWithSnapshotInTx(tx, { ...params, now }, snapshot)
}

export interface DailyReviewAttemptPreload {
  /** 本次作答之前该词的技能统计（WordScore 刷新用）。 */
  stats: Array<{ type: string; score: number; practiceCount: number }>
  typingStats: Array<{ mode: string; score: number; practiceCount: number }>
  /** 今天该词已有的日聚合行。 */
  todayRows: DailyWordReview[]
}

/**
 * 与 recordDailyReviewAttemptInTx 结果一致，但用调用方预先读好的词级数据刷新 WordScore，
 * 避免在事务里为同一词重复查询技能/拼读/当日行（答题热路径用）。
 */
export async function recordDailyReviewAttemptWithSnapshotInTx(
  tx: Prisma.TransactionClient,
  params: RecordDailyReviewParams,
  preload: DailyReviewAttemptPreload,
  recordTraining = false
): Promise<DailyWordReview> {
  const now = params.now ?? new Date()
  const today = todayKey(now)
  const existing = preload.todayRows.find(row => row.skill === params.skill)
  const daily = nextDailyAttempt(params, existing, now, today)
  const todayRows = [...preload.todayRows.filter(row => row.skill !== daily.skill), daily]
  const snapshot = buildWordScoreRefreshSnapshot(preload.stats, preload.typingStats, todayRows, today)
  await saveAnswerSnapshot(tx, daily, snapshot.data, recordTraining)
  return daily
}

/** 延迟结算期间返回给客户端的展示值：当前 FSRS 状态 + 当天未落库的计数。 */
export function deferredPracticeFields(
  stat: VocabularyStatInput | null | undefined,
  row: Pick<DailyWordReview, 'attempts' | 'correctCount'>,
  now: Date = new Date()
): FsrsStatFields {
  const base = buildFsrsFieldsFromStat(stat ?? {}, now)
  return {
    ...base,
    practiceCount: base.practiceCount + row.attempts,
    correctCount: base.correctCount + row.correctCount,
    lastPractice: now
  }
}

/** 当天已结算后再次作答：只累计展示计数，不再推进 FSRS。 */
export function settledPracticeFields(
  stat: VocabularyStatInput | null | undefined,
  isCorrect: boolean,
  now: Date = new Date()
): FsrsStatFields {
  const base = buildFsrsFieldsFromStat(stat ?? {}, now)
  return {
    ...base,
    practiceCount: base.practiceCount + 1,
    correctCount: base.correctCount + (isCorrect ? 1 : 0),
    lastPractice: now
  }
}

/** 结算评级：全天全对且答对遍数 ≥3 时由 Good 升级 Easy——多练的收益落在间隔上。 */
function settleGrade(row: DailyWordReview): Grade {
  const { grade } = gradeDailyReview(row.firstTryCorrect, row.lastCorrect)
  return grade === Rating.Good && row.correctCount >= EASY_SETTLE_MIN_CORRECT ? Rating.Easy : grade
}

function defaultVocabularyStat(learnerId: string, wordId: string, type: string): VocabularyStat {
  return {
    learnerId,
    wordId,
    type,
    practiceCount: 0,
    correctCount: 0,
    lastPractice: null,
    score: 0,
    scoreSuccesses: 0,
    wrongStreak: 0,
    wrongStreakHigh: false,
    due: null,
    stability: 0,
    difficulty: 0,
    reps: 0,
    lapses: 0,
    fsrsState: 'New',
    lastReview: null,
    retrievability: 0,
    recentLapse: false,
    learningSteps: 0,
    scheduledDays: 0
  }
}

function defaultTypingStat(learnerId: string, wordId: string, mode: string): TypingModeStat {
  return {
    learnerId,
    wordId,
    mode,
    practiceCount: 0,
    correctCount: 0,
    lastPractice: null,
    score: 0,
    scoreSuccesses: 0,
    wrongStreak: 0,
    wrongStreakHigh: false,
    due: null,
    stability: 0,
    difficulty: 0,
    reps: 0,
    lapses: 0,
    fsrsState: 'New',
    lastReview: null,
    retrievability: 0,
    recentLapse: false,
    learningSteps: 0,
    scheduledDays: 0
  }
}

function typingStatInputForMode(
  typingByKey: Map<string, TypingModeStat>,
  learnerId: string,
  wordId: string,
  mode: string
): VocabularyStatInput {
  const existing = typingByKey.get(`${wordId}:${mode}`)
  if (existing) return existing
  let prior: TypingModeStat | undefined
  for (const stat of typingByKey.values()) {
    if (stat.learnerId !== learnerId || stat.wordId !== wordId || stat.mode === mode) continue
    if (stat.practiceCount <= 0) continue
    if (!prior || stat.reps > prior.reps) prior = stat
  }
  if (!prior) return { practiceCount: 0, correctCount: 0 }
  return {
    practiceCount: 0,
    correctCount: 0,
    stability: prior.stability,
    difficulty: prior.difficulty,
    reps: Math.min(1, prior.reps),
    lapses: prior.lapses,
    fsrsState: 'Learning',
    lastReview: prior.lastReview,
    lastPractice: prior.lastPractice,
    retrievability: prior.retrievability,
    recentLapse: false,
    learningSteps: 0,
    scheduledDays: 0
  }
}

/**
 * 批量结算待落 FSRS 的每日行：用预读的技能/拼读状态在内存里顺序推进，
 * 改动的统计行和 settledAt 留给调用方一次落库。
 */
function settleFsrsRows(rows: DailyWordReview[], maps: SettlementState, now: Date): number {
  let applied = 0
  const mark = (row: DailyWordReview) => {
    row.settledAt = now
    maps.dirtyDaily.add(row)
    applied++
  }

  for (const row of rows) {
    const grade = settleGrade(row)
    if (row.skill === 'typing') {
      const modes = normalizeModeStats(row.modeStats)
      let touched = false
      for (const mode of TYPING_MODE_ORDER) {
        const attempt = modes[mode]
        if (!attempt || attempt.attempts <= 0) continue
        const key = `${row.wordId}:${mode}`
        const existing = maps.typing.get(key)
        const input = typingStatInputForMode(maps.typing, row.learnerId, row.wordId, mode)
        const fields = processPracticeWithRating(
          input,
          grade,
          row.lastCorrect,
          settlementTime(row, input.lastReview)
        )
        const { practiceCount: _practice, correctCount: _correct, ...schedule } = fsrsWriteFields(fields)
        const next = existing ?? maps.newTyping(row.wordId, mode)
        Object.assign(next, schedule, {
          practiceCount: (input.practiceCount ?? 0) + attempt.attempts,
          correctCount: (input.correctCount ?? 0) + attempt.correct
        })
        maps.typing.set(key, next)
        maps.dirtyTyping.add(next)

        // 和现有拼读逻辑一致：默写/听写同步到「会写」统计。
        if (mode === 'recall' || mode === 'dictation') {
          const writingKey = `${row.wordId}:writing`
          const writing = maps.vocabulary.get(writingKey)
          const nextWriting = writing ?? maps.newVocabulary(row.wordId, 'writing')
          Object.assign(nextWriting, schedule, {
            practiceCount: (writing?.practiceCount ?? 0) + attempt.attempts,
            correctCount: (writing?.correctCount ?? 0) + attempt.correct
          })
          maps.vocabulary.set(writingKey, nextWriting)
          maps.dirtyVocabulary.add(nextWriting)
        }
        touched = true
      }
      if (touched) mark(row)
      continue
    }

    const stat = maps.vocabulary.get(`${row.wordId}:${row.skill}`)
    if (!stat) continue
    const fields = processPracticeWithRating(
      stat,
      grade,
      row.lastCorrect,
      settlementTime(row, stat.lastReview)
    )
    const { practiceCount: _practice, correctCount: _correct, ...schedule } = fsrsWriteFields(fields)
    Object.assign(stat, schedule, {
      practiceCount: stat.practiceCount + row.attempts,
      correctCount: stat.correctCount + row.correctCount
    })
    maps.dirtyVocabulary.add(stat)
    mark(row)
  }
  return applied
}

/**
 * 结算每日聚合。默认只结算「今天已改对」和「今天以前」的 Review 词：
 * - 今天第一次没对、还没补救：留到当天补救，隔天按 Again 结算；
 * - 一天内同一词只落一次 FSRS（settledAt 非空后不再结算）。
 */
export async function settleDailyReviewsInTx(
  tx: Prisma.TransactionClient,
  learnerId: string,
  options: SettleDailyReviewsOptions = {}
): Promise<number> {
  if (options.wordIds?.length === 0) return 0
  const now = options.now ?? new Date()
  const snapshot = await loadPendingSettlement(tx, learnerId, options, todayKey(now))
  const { settled, writes } = planSettlement(learnerId, snapshot, options, now)
  await saveSettlementWrites(tx, learnerId, now, writes)
  return settled
}

/** 一条语句预读待结算词的全部状态；extra 并入同一事务的其它预读。 */
export function loadPendingSettlement<E extends object = object>(
  tx: Prisma.TransactionClient,
  learnerId: string,
  options: SettleDailyReviewsOptions,
  today: string,
  extra?: Prisma.Sql
) {
  return loadSettlementSnapshot<E>(tx, learnerId, pendingSettlementSql(options, today), today, extra)
}

export function planSettlement(
  learnerId: string,
  snapshot: { stats: VocabularyStat[]; typingStats: TypingModeStat[]; dailyRows: DailyWordReview[] },
  options: SettleDailyReviewsOptions,
  now: Date
): { settled: number; writes: SettlementWrites | null } {
  const today = todayKey(now)
  const rows = snapshot.dailyRows.filter(row => isPendingSettlement(row, options, today))
  if (rows.length === 0) return { settled: 0, writes: null }

  const state: SettlementState = {
    vocabulary: new Map(snapshot.stats.map(stat => [`${stat.wordId}:${stat.type}`, stat])),
    typing: new Map(snapshot.typingStats.map(stat => [`${stat.wordId}:${stat.mode}`, stat])),
    dirtyVocabulary: new Set(),
    dirtyTyping: new Set(),
    dirtyDaily: new Set(),
    newVocabulary: (wordId, type) => defaultVocabularyStat(learnerId, wordId, type),
    newTyping: (wordId, mode) => defaultTypingStat(learnerId, wordId, mode)
  }
  const settled = settleFsrsRows(rows.filter(row => row.wasReview && row.settledAt == null), state, now)
  // 终身掌握分每天也只结算一次；新词没有 FSRS 延迟结算，同样在这里落分。
  const scores = applyScoreForDailyRows(rows.filter(row => row.scoreSettledAt == null), now, state, snapshot.dailyRows)
  return {
    settled,
    writes: {
      stats: [...state.dirtyVocabulary],
      typingStats: [...state.dirtyTyping],
      dailyRows: [...state.dirtyDaily],
      scores
    }
  }
}

/** 会真正被结算的行（待落 FSRS 的 Review 行，或待落分的行，且满足今日/已完成过滤）。 */
function isPendingSettlement(row: DailyWordReview, options: SettleDailyReviewsOptions, today: string) {
  if (!((row.wasReview && row.settledAt == null) || row.scoreSettledAt == null)) return false
  if (options.skill && row.skill !== options.skill) return false
  if (options.scoreOnly) {
    if (row.wasReview || row.skill === 'typing' || !row.lastCorrect || readAllowRepeat(row.modeStats)) return false
    const hintMap = new Map(options.scoreOnly.map(hint => [
      `${hint.wordId}:${hint.skill}:${hint.date}`, hint.updatedAt.getTime()
    ]))
    const fresh = hintMap.get(`${row.wordId}:${row.skill}:${row.date}`) === row.updatedAt.getTime()
    if (!fresh) return false
  }
  if (row.date < today) return true
  return row.date === today && options.includeToday !== false && (options.settleOnlyFinished === false || row.lastCorrect)
}

/** isPendingSettlement 的 SQL 预筛，只用来确定要读哪些词。 */
function pendingSettlementSql(options: SettleDailyReviewsOptions, today: string): Prisma.Sql {
  const wordIds = options.wordIds ?? (options.scoreOnly && [...new Set(options.scoreOnly.map(hint => hint.wordId))])
  const open = Prisma.sql`((was_review AND settled_at IS NULL) OR score_settled_at IS NULL)`
  // 指定了词时让规划器走主键。settled_at 二级索引的位图扫描会升级成整表谓词锁，牵连其他学生。
  const and = wordIds ? [anyWord(wordIds), Prisma.sql`CASE WHEN ${open} THEN true ELSE false END`] : [open]
  if (options.skill) and.push(Prisma.sql`skill = ${options.skill}`)
  if (options.scoreOnly) and.push(Prisma.sql`NOT was_review AND skill <> 'typing' AND last_correct`)
  if (options.includeToday === false) and.push(Prisma.sql`date < ${today}`)
  else if (options.settleOnlyFinished === false) and.push(Prisma.sql`date <= ${today}`)
  else and.push(Prisma.sql`(date < ${today} OR (date = ${today} AND last_correct))`)
  return Prisma.join(and, ' AND ')
}

/** 与 isPendingSettlement 一致的 Prisma 条件，供事务外预检。 */
export function pendingSettlementWhere(
  learnerId: string,
  options: SettleDailyReviewsOptions,
  today: string
): Prisma.DailyWordReviewWhereInput {
  const includeToday = options.includeToday !== false
  const settleOnlyFinished = options.settleOnlyFinished !== false
  const and: Prisma.DailyWordReviewWhereInput[] = [
    { OR: [{ wasReview: true, settledAt: null }, { scoreSettledAt: null }] }
  ]
  if (options.skill) and.push({ skill: options.skill })
  if (options.wordIds?.length) and.push({ wordId: { in: options.wordIds } })
  if (settleOnlyFinished && includeToday) {
    // 今天还没改对的行留到当天补救，不算待结算。
    and.push({ OR: [{ date: { lt: today } }, { date: today, lastCorrect: true }] })
  } else {
    and.push({ date: includeToday ? { lte: today } : { lt: today } })
  }
  return { learnerId, AND: and }
}

/** 只读预检：是否有满足条件的待结算行（可用于和别的只读查询并行）。 */
export async function hasPendingDailySettlement(
  learnerId: string,
  options: SettleDailyReviewsOptions = {}
): Promise<boolean> {
  if (options.wordIds && options.wordIds.length === 0) return false
  const now = options.now ?? new Date()
  const pending = await prisma.dailyWordReview.findFirst({
    where: pendingSettlementWhere(learnerId, options, todayKey(now)),
    select: { learnerId: true }
  })
  return pending != null
}

/** 已确认有待结算行时直接跑结算事务；Serializable 冲突失败返回 0，留给交卷/flush/下一次补。 */
export async function settlePendingDailyReviews(
  learnerId: string,
  options: SettleDailyReviewsOptions = {},
  operation: SettlementOperation = 'settle'
): Promise<number> {
  if (!options.wordIds) {
    // 在事务外找出待结算的词，事务内只按主键读这些词。
    const rows = await prisma.dailyWordReview.findMany({
      where: pendingSettlementWhere(learnerId, options, todayKey(options.now)),
      select: { wordId: true },
      distinct: ['wordId']
    })
    if (!rows.length) return 0
    options = { ...options, wordIds: rows.map(row => row.wordId) }
  }
  try {
    return await runSerializable(
      tx => settleDailyReviewsInTx(tx, learnerId, options),
      options.maxTxAttempts ?? 2,
      operation,
      learnerId
    )
  } catch (error) {
    if (isRetryableTxError(error)) return 0
    throw error
  }
}

export async function settleDailyReviews(
  learnerId: string,
  options: SettleDailyReviewsOptions = {}
): Promise<number> {
  if (!(await hasPendingDailySettlement(learnerId, options))) return 0
  return runSerializable(tx => settleDailyReviewsInTx(tx, learnerId, options), options.maxTxAttempts, 'settle', learnerId)
}

/**
 * 取词/队列加载时的惰性结算：高并发下 Serializable 事务可能连续冲突，失败就跳过，
 * 不阻塞取词；真正该落的 FSRS/分数会在交卷、拼读 flush 或下一次结算时补上。
 */
export async function trySettleDailyReviews(
  learnerId: string,
  options: SettleDailyReviewsOptions = {}
): Promise<number> {
  if (!(await hasPendingDailySettlement(learnerId, options))) return 0
  return settlePendingDailyReviews(learnerId, { ...options, maxTxAttempts: 2 })
}

/**
 * 当天第一次学的词数，用于每日新词上限。
 * 快速筛选写的行带 settledAt，不占名额；普通新词的行不走结算，settledAt 一直为空。
 */
export async function countNewWordsToday(
  learnerId: string,
  skill: DailyReviewSkill | undefined,
  now: Date = new Date()
): Promise<number> {
  return prisma.dailyWordReview.count({
    where: {
      learnerId,
      date: todayKey(now),
      wasReview: false,
      settledAt: null,
      ...(skill ? { skill } : {})
    }
  })
}

/** 当天仍需补救（最后一次没对）或已完成的词，用于智能队列去重/补救。 */
export async function getTodayDailyReviews(
  learnerId: string,
  wordIds: string[],
  skill: DailyReviewSkill,
  now: Date = new Date()
) {
  if (!wordIds.length) return []
  return prisma.dailyWordReview.findMany({
    where: {
      learnerId,
      skill,
      date: todayKey(now),
      wordId: { in: wordIds }
    },
    select: {
      wordId: true,
      firstTryCorrect: true,
      lastCorrect: true,
      modeStats: true,
      settledAt: true,
      attempts: true,
      correctCount: true,
      updatedAt: true
    }
  })
}
