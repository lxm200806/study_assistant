import { Prisma, type DailyWordReview, type TypingModeStat, type VocabularyStat } from '@prisma/client'
import { Rating, type Grade } from 'ts-fsrs'
import prisma from '../prisma/client'
import { isRetryableTxError, runSerializable } from '../prisma/tx'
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
import { applyScoreForDailyRowInTx, applyScoreForDailyRowsInTx, refreshWordScoreInTx } from './word-score.service'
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

async function writeDailyReviewAttemptInTx(
  tx: Prisma.TransactionClient,
  params: RecordDailyReviewParams,
  existing: DailyWordReview | null
): Promise<DailyWordReview> {
  const now = params.now ?? new Date()
  const date = todayKey(now)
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
    return tx.dailyWordReview.update({
      where: {
        learnerId_wordId_skill_date: {
          learnerId: existing.learnerId,
          wordId: existing.wordId,
          skill: existing.skill,
          date: existing.date
        }
      },
      data: {
        attempts: { increment: 1 },
        ...(params.isCorrect ? { correctCount: { increment: 1 } } : {}),
        lastCorrect: params.isCorrect,
        dailyScore: nextDailyScore(existing.dailyScore, params.isCorrect, existing.correctCount),
        // 结算按这个时间算，跟作答时间走，不用数据库自动生成的时间。
        updatedAt: now,
        ...(modeStats ? { modeStats: reopen ? withScoredModes(modeStats, earlierModes) : modeStats } : {}),
        ...(reopen ? { scoreSettledAt: null } : {})
      }
    })
  }

  return tx.dailyWordReview.create({
    data: {
      learnerId: params.learnerId,
      wordId: params.wordId,
      skill: params.skill,
      date,
      attempts: 1,
      correctCount: params.isCorrect ? 1 : 0,
      firstTryCorrect: params.firstTryCorrect ?? params.isCorrect,
      lastCorrect: params.isCorrect,
      dailyScore: nextDailyScore(0, params.isCorrect, 0),
      wasReview: params.hadPriorPractice,
      updatedAt: now,
      modeStats: modeStats ?? {}
    }
  })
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
  const date = todayKey(now)
  const existing = await tx.dailyWordReview.findUnique({
    where: {
      learnerId_wordId_skill_date: {
        learnerId: params.learnerId,
        wordId: params.wordId,
        skill: params.skill,
        date
      }
    }
  })
  const daily = await writeDailyReviewAttemptInTx(tx, params, existing)
  await refreshWordScoreInTx(tx, params.learnerId, params.wordId, now)
  return daily
}

export interface DailyReviewAttemptPreload {
  existing: DailyWordReview | null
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
  preload: DailyReviewAttemptPreload
): Promise<DailyWordReview> {
  const now = params.now ?? new Date()
  const today = todayKey(now)
  const daily = await writeDailyReviewAttemptInTx(tx, params, preload.existing)
  const todayRows = [...preload.todayRows.filter(row => row.skill !== daily.skill), daily]
  const snapshot = buildWordScoreRefreshSnapshot(preload.stats, preload.typingStats, todayRows, today)
  await tx.wordScore.upsert({
    where: { learnerId_wordId: { learnerId: params.learnerId, wordId: params.wordId } },
    create: { learnerId: params.learnerId, wordId: params.wordId, ...snapshot.data },
    update: snapshot.data
  })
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

async function writeVocabularyStatsBatch(
  tx: Prisma.TransactionClient,
  stats: VocabularyStat[]
): Promise<void> {
  if (stats.length === 0) return
  const values = stats.map(
    stat =>
      Prisma.sql`(${stat.learnerId}, ${stat.wordId}, ${stat.type}, ${stat.practiceCount}, ${stat.correctCount}, ${stat.lastPractice}, ${stat.score}, ${stat.scoreSuccesses}, ${stat.wrongStreak}, ${stat.wrongStreakHigh}, ${stat.due}, ${stat.stability}, ${stat.difficulty}, ${stat.reps}, ${stat.lapses}, ${stat.fsrsState}, ${stat.lastReview}, ${stat.retrievability}, ${stat.recentLapse}, ${stat.learningSteps}, ${stat.scheduledDays})`
  )
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO "zy_usr_vocabulary_stat"
      ("learner_id", "word_id", "type", "practice_count", "correct_count", "last_practice",
       "score", "score_successes", "wrong_streak", "wrong_streak_high",
       "due", "stability", "difficulty", "reps", "lapses", "fsrs_state",
       "last_review", "retrievability", "recent_lapse", "learning_steps", "scheduled_days")
    VALUES ${Prisma.join(values)}
    ON CONFLICT ("learner_id", "word_id", "type") DO UPDATE SET
      "practice_count" = EXCLUDED."practice_count",
      "correct_count" = EXCLUDED."correct_count",
      "last_practice" = EXCLUDED."last_practice",
      "score" = EXCLUDED."score",
      "score_successes" = EXCLUDED."score_successes",
      "wrong_streak" = EXCLUDED."wrong_streak",
      "wrong_streak_high" = EXCLUDED."wrong_streak_high",
      "due" = EXCLUDED."due",
      "stability" = EXCLUDED."stability",
      "difficulty" = EXCLUDED."difficulty",
      "reps" = EXCLUDED."reps",
      "lapses" = EXCLUDED."lapses",
      "fsrs_state" = EXCLUDED."fsrs_state",
      "last_review" = EXCLUDED."last_review",
      "retrievability" = EXCLUDED."retrievability",
      "recent_lapse" = EXCLUDED."recent_lapse",
      "learning_steps" = EXCLUDED."learning_steps",
      "scheduled_days" = EXCLUDED."scheduled_days"
  `)
}

async function writeTypingStatsBatch(
  tx: Prisma.TransactionClient,
  stats: TypingModeStat[]
): Promise<void> {
  if (stats.length === 0) return
  const values = stats.map(
    stat =>
      Prisma.sql`(${stat.learnerId}, ${stat.wordId}, ${stat.mode}, ${stat.practiceCount}, ${stat.correctCount}, ${stat.lastPractice}, ${stat.score}, ${stat.scoreSuccesses}, ${stat.wrongStreak}, ${stat.wrongStreakHigh}, ${stat.due}, ${stat.stability}, ${stat.difficulty}, ${stat.reps}, ${stat.lapses}, ${stat.fsrsState}, ${stat.lastReview}, ${stat.retrievability}, ${stat.recentLapse}, ${stat.learningSteps}, ${stat.scheduledDays})`
  )
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO "zy_usr_typing_mode_stat"
      ("learner_id", "word_id", "mode", "practice_count", "correct_count", "last_practice",
       "score", "score_successes", "wrong_streak", "wrong_streak_high",
       "due", "stability", "difficulty", "reps", "lapses", "fsrs_state",
       "last_review", "retrievability", "recent_lapse", "learning_steps", "scheduled_days")
    VALUES ${Prisma.join(values)}
    ON CONFLICT ("learner_id", "word_id", "mode") DO UPDATE SET
      "practice_count" = EXCLUDED."practice_count",
      "correct_count" = EXCLUDED."correct_count",
      "last_practice" = EXCLUDED."last_practice",
      "score" = EXCLUDED."score",
      "score_successes" = EXCLUDED."score_successes",
      "wrong_streak" = EXCLUDED."wrong_streak",
      "wrong_streak_high" = EXCLUDED."wrong_streak_high",
      "due" = EXCLUDED."due",
      "stability" = EXCLUDED."stability",
      "difficulty" = EXCLUDED."difficulty",
      "reps" = EXCLUDED."reps",
      "lapses" = EXCLUDED."lapses",
      "fsrs_state" = EXCLUDED."fsrs_state",
      "last_review" = EXCLUDED."last_review",
      "retrievability" = EXCLUDED."retrievability",
      "recent_lapse" = EXCLUDED."recent_lapse",
      "learning_steps" = EXCLUDED."learning_steps",
      "scheduled_days" = EXCLUDED."scheduled_days"
  `)
}

/**
 * 批量结算待落 FSRS 的每日行：用预读的技能/拼读状态在内存里顺序推进，
 * 最后一次性 upsert 改动的统计行并批量标记 settledAt，不再逐词查询更新。
 */
async function settleFsrsRows(
  tx: Prisma.TransactionClient,
  rows: DailyWordReview[],
  maps: { vocabulary: Map<string, VocabularyStat>; typing: Map<string, TypingModeStat> },
  now: Date
): Promise<number> {
  const dirtyVocabulary = new Map<string, VocabularyStat>()
  const dirtyTyping = new Map<string, TypingModeStat>()
  const appliedRows: DailyWordReview[] = []

  for (const row of rows) {
    const grade = settleGrade(row)
    if (row.skill === 'typing') {
      const modes = normalizeModeStats(row.modeStats)
      let applied = false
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
        const next = existing ?? defaultTypingStat(row.learnerId, row.wordId, mode)
        Object.assign(next, schedule, {
          practiceCount: (input.practiceCount ?? 0) + attempt.attempts,
          correctCount: (input.correctCount ?? 0) + attempt.correct
        })
        maps.typing.set(key, next)
        dirtyTyping.set(key, next)

        // 和现有拼读逻辑一致：默写/听写同步到「会写」统计。
        if (mode === 'recall' || mode === 'dictation') {
          const writingKey = `${row.wordId}:writing`
          const writing = maps.vocabulary.get(writingKey)
          const nextWriting = writing ?? defaultVocabularyStat(row.learnerId, row.wordId, 'writing')
          Object.assign(nextWriting, schedule, {
            practiceCount: (writing?.practiceCount ?? 0) + attempt.attempts,
            correctCount: (writing?.correctCount ?? 0) + attempt.correct
          })
          maps.vocabulary.set(writingKey, nextWriting)
          dirtyVocabulary.set(writingKey, nextWriting)
        }
        applied = true
      }
      if (applied) appliedRows.push(row)
      continue
    }

    const key = `${row.wordId}:${row.skill}`
    const stat = maps.vocabulary.get(key)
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
    dirtyVocabulary.set(key, stat)
    appliedRows.push(row)
  }

  await writeVocabularyStatsBatch(tx, [...dirtyVocabulary.values()])
  await writeTypingStatsBatch(tx, [...dirtyTyping.values()])
  if (appliedRows.length > 0) {
    await tx.dailyWordReview.updateMany({
      where: {
        learnerId: rows[0].learnerId,
        settledAt: null,
        OR: appliedRows.map(row => ({ wordId: row.wordId, skill: row.skill, date: row.date }))
      },
      data: { settledAt: now }
    })
  }
  return appliedRows.length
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
  const now = options.now ?? new Date()
  const today = todayKey(now)
  const settleOnlyFinished = options.settleOnlyFinished !== false
  // FSRS 待结算行与待落分行合并为一次查询（筛选条件与 pendingSettlementWhere 一致）。
  const rows = await tx.dailyWordReview.findMany({
    where: pendingSettlementWhere(learnerId, options, today),
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }]
  })
  if (rows.length === 0) return 0

  const fsrsRows = rows.filter(row => row.wasReview && row.settledAt == null)
  const scoreRows = rows.filter(row => row.scoreSettledAt == null)
  const wordIds = [...new Set(rows.map(row => row.wordId))]
  const dates = [...new Set([...rows.map(row => row.date), today])]

  // 预读一次：FSRS 推进、分数结算和词分快照共用同一份数据。
  const [vocabularyStats, typingStats, dailyRows] = await Promise.all([
    tx.vocabularyStat.findMany({ where: { learnerId, wordId: { in: wordIds } } }),
    tx.typingModeStat.findMany({ where: { learnerId, wordId: { in: wordIds } } }),
    tx.dailyWordReview.findMany({
      where: { learnerId, wordId: { in: wordIds }, date: { in: dates } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }]
    })
  ])
  const vocabByKey = new Map<string, VocabularyStat>()
  for (const stat of vocabularyStats) vocabByKey.set(`${stat.wordId}:${stat.type}`, { ...stat })
  const typingByKey = new Map<string, TypingModeStat>()
  for (const stat of typingStats) typingByKey.set(`${stat.wordId}:${stat.mode}`, { ...stat })

  const settled =
    fsrsRows.length > 0
      ? await settleFsrsRows(tx, fsrsRows, { vocabulary: vocabByKey, typing: typingByKey }, now)
      : 0

  // 终身掌握分每天也只结算一次；新词没有 FSRS 延迟结算，同样在这里落分。
  const pendingScoreRows = scoreRows.filter(
    row => !(row.date === today && settleOnlyFinished && !row.lastCorrect)
  )
  // 认读类行批量算分（复用预读数据，不再查询）；拼读行涉及认读记分等，放在后面逐行处理，保证最终词分含两边结果。
  await applyScoreForDailyRowsInTx(
    tx,
    pendingScoreRows.filter(row => row.skill !== 'typing'),
    now,
    {
      stats: [...vocabByKey.values()].map(stat => ({
        wordId: stat.wordId,
        type: stat.type,
        practiceCount: stat.practiceCount,
        score: stat.score,
        scoreSuccesses: stat.scoreSuccesses,
        wrongStreak: stat.wrongStreak
      })),
      typingStats: [...typingByKey.values()].map(stat => ({
        wordId: stat.wordId,
        mode: stat.mode,
        score: stat.score,
        practiceCount: stat.practiceCount
      })),
      dailyRows
    }
  )
  for (const row of pendingScoreRows.filter(row => row.skill === 'typing')) {
    await applyScoreForDailyRowInTx(tx, row, now)
  }

  return settled
}

/**
 * 与 settleDailyReviewsInTx 的筛选条件保持一致：会真正被结算的行
 * （待落 FSRS 的 Review 行，或待落分的行，且满足今日/已完成过滤）。
 */
function pendingSettlementWhere(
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
  options: SettleDailyReviewsOptions = {}
): Promise<number> {
  try {
    return await runSerializable(
      tx => settleDailyReviewsInTx(tx, learnerId, options),
      options.maxTxAttempts ?? 2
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
  return runSerializable(tx => settleDailyReviewsInTx(tx, learnerId, options), options.maxTxAttempts)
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

/**
 * 一次查询同时得到：当天该技能的日聚合行（按词过滤）和当天新词数（新词上限用）。
 * 取词/队列加载两条用途都共享这份数据，比 count + findMany 两次查询少一次库往返。
 */
export async function loadTodayDailyOverview(
  learnerId: string,
  skill: DailyReviewSkill | undefined,
  wordIds: string[],
  now: Date = new Date()
) {
  const rows = await prisma.dailyWordReview.findMany({
    where: {
      learnerId,
      date: todayKey(now),
      ...(skill ? { skill } : {})
    },
    select: {
      wordId: true,
      skill: true,
      firstTryCorrect: true,
      lastCorrect: true,
      modeStats: true,
      settledAt: true,
      attempts: true,
      correctCount: true,
      updatedAt: true,
      wasReview: true
    }
  })
  const wanted = new Set(wordIds)
  return {
    rows: wanted.size ? rows.filter(row => wanted.has(row.wordId)) : [],
    newWordsToday: rows.filter(row => !row.wasReview && row.settledAt == null).length
  }
}
