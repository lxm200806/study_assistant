import { Prisma, type DailyWordReview } from '@prisma/client'
import { Rating } from 'ts-fsrs'
import prisma from '../prisma/client'
import { todayKey } from '../utils/date-key'
import { gradeDailyReview } from './screening-logic'
import {
  hasRecognizedCredit,
  normalizeModeStats,
  scoredModes,
  withRecognizedCredit,
  type ModeStats
} from './mode-stats'
import { fsrsWriteFields, processPracticeWithRating, settlementTime } from './review-engine.service'
import {
  activityWeight,
  applyScoreOutcome,
  recalledInTyping,
  type ScoreOutcome,
  type WordScoreBreakdown
} from './word-score'
import {
  buildWordScoreRefreshSnapshot,
  dueInDays,
  type DueDays,
  type DueStatRow,
  mapWordScoreListRow,
  nextScoreColumns,
  scoreStateOf
} from './word-score-logic'

type Tx = Prisma.TransactionClient

const RECOGNIZE_SKILLS = ['reading', 'listening']
const RECALL_MODES = ['self', 'recall', 'dictation']

/**
 * 默写、听写、闪记拼对了，说明认得：给认读记一次答对，认读的复习时间一起往后排。
 * 认读当天练过的以它自己的结果为准；一个词一天只记一次。
 */
async function creditRecognitionInTx(tx: Tx, row: DailyWordReview, outcome: ScoreOutcome) {
  if (outcome === 'again' || hasRecognizedCredit(row.modeStats)) return
  const modes = normalizeModeStats(row.modeStats)
  if (!recalledInTyping(modes)) return
  const { learnerId, wordId, date } = row
  const ownRows = await tx.dailyWordReview.count({
    where: { learnerId, wordId, date, skill: { in: RECOGNIZE_SKILLS } }
  })
  if (ownRows > 0) return

  // 认读记分的「当天答对遍数」＝默写类模式当天拼对的次数。
  const recalledCorrect = RECALL_MODES.reduce((sum, mode) => sum + (modes[mode]?.correct ?? 0), 0)

  const key = { learnerId, wordId, type: 'reading' }
  const existing = await tx.vocabularyStat.findUnique({ where: { learnerId_wordId_type: key } })
  const fields = processPracticeWithRating(
    existing ?? {},
    outcome === 'hard' ? Rating.Hard : Rating.Good,
    true,
    settlementTime(row, existing?.lastReview)
  )
  const data = {
    ...fsrsWriteFields(fields),
    ...applyScoreOutcome(scoreStateOf(existing), outcome, recalledCorrect, activityWeight('reading'))
  }
  const credited = await tx.vocabularyStat.upsert({
    where: { learnerId_wordId_type: key },
    create: { ...key, ...data },
    update: data
  })
  await tx.dailyWordReview.update({
    where: { learnerId_wordId_skill_date: { learnerId, wordId, skill: row.skill, date } },
    data: { modeStats: withRecognizedCredit(row.modeStats) }
  })
  return credited
}

/** 当天拼读已经给认读记过分时，认读再答对不重复涨；答错照常扣。 */
async function creditedByTypingInTx(tx: Tx, row: DailyWordReview): Promise<boolean> {
  if (!RECOGNIZE_SKILLS.includes(row.skill)) return false
  const typing = await tx.dailyWordReview.findUnique({
    where: {
      learnerId_wordId_skill_date: { learnerId: row.learnerId, wordId: row.wordId, skill: 'typing', date: row.date }
    },
    select: { modeStats: true }
  })
  return hasRecognizedCredit(typing?.modeStats)
}

/**
 * 把一条日聚合记录结算为「峰值电量」事件（每个 word×skill×date 只做一次）。
 * 拼读按 mode_stats 逐模式记分（权重按模式）；认读四技能直接记到 VocabularyStat。
 * 增益按当天答对遍数（1 遍 +10，最多 +16），Hard 只 +5；不再依赖稳定期。
 * 结算后刷新该词的 WordScore 缓存。
 */
export async function applyScoreForDailyRowInTx(
  tx: Tx,
  row: DailyWordReview,
  now: Date = new Date(),
  outcomeOverride?: ScoreOutcome
): Promise<boolean> {
  if (row.scoreSettledAt) return false

  const outcome = outcomeOverride ?? gradeDailyReview(row.firstTryCorrect, row.lastCorrect).name

  if (row.skill === 'typing') {
    const modes = normalizeModeStats(row.modeStats)
    const scored = scoredModes(row.modeStats)
    for (const mode of Object.keys(modes).filter(name => !scored.includes(name)) as Array<keyof ModeStats>) {
      const attempt = modes[mode]
      if (!attempt || attempt.attempts <= 0) continue

      const existing = await tx.typingModeStat.findUnique({
        where: {
          learnerId_wordId_mode: {
            learnerId: row.learnerId,
            wordId: row.wordId,
            mode
          }
        }
      })
      const data = nextScoreColumns(scoreStateOf(existing), outcome, attempt.correct, activityWeight(mode))
      if (existing) {
        await tx.typingModeStat.update({
          where: {
            learnerId_wordId_mode: {
              learnerId: existing.learnerId,
              wordId: existing.wordId,
              mode: existing.mode
            }
          },
          data
        })
      } else {
        await tx.typingModeStat.create({
          data: {
            learnerId: row.learnerId,
            wordId: row.wordId,
            mode,
            ...data
          }
        })
      }
    }
    await creditRecognitionInTx(tx, row, outcome)
  } else if (outcome === 'again' || !(await creditedByTypingInTx(tx, row))) {
    const existing = await tx.vocabularyStat.findUnique({
      where: {
        learnerId_wordId_type: {
          learnerId: row.learnerId,
          wordId: row.wordId,
          type: row.skill
        }
      }
    })
    const data = nextScoreColumns(scoreStateOf(existing), outcome, row.correctCount, activityWeight(row.skill))
    if (existing) {
      await tx.vocabularyStat.update({
        where: {
          learnerId_wordId_type: {
            learnerId: existing.learnerId,
            wordId: existing.wordId,
            type: existing.type
          }
        },
        data
      })
    } else {
      await tx.vocabularyStat.create({
        data: {
          learnerId: row.learnerId,
          wordId: row.wordId,
          type: row.skill,
          ...data
        }
      })
    }
  }

  await tx.dailyWordReview.update({
    where: {
      learnerId_wordId_skill_date: {
        learnerId: row.learnerId,
        wordId: row.wordId,
        skill: row.skill,
        date: row.date
      }
    },
    data: { scoreSettledAt: now }
  })
  await refreshWordScoreInTx(tx, row.learnerId, row.wordId, now)
  return true
}

interface DailyScoreStatsRow {
  wordId: string
  type: string
  practiceCount: number
  score: number
  scoreSuccesses: number
  wrongStreak: number
}

interface DailyScoreTypingRow extends Omit<DailyScoreStatsRow, 'type'> {
  mode: string
}

interface DailyScorePreload {
  stats: DailyScoreStatsRow[]
  typingStats: DailyScoreTypingRow[]
  dailyRows: DailyWordReview[]
}

/** 同一事务内先结算认读，再按日期累计拼读。两者共用预读，每个词只落一次快照。 */
export async function applyScoreForDailyRowsInTx(
  tx: Tx,
  rows: DailyWordReview[],
  now: Date,
  preload: DailyScorePreload
): Promise<void> {
  const pending = rows.filter(row => !row.scoreSettledAt)
  if (pending.length === 0) return
  const learnerId = pending[0].learnerId
  const wordIds = [...new Set(pending.map(row => row.wordId))]
  const today = todayKey(now)
  const statsByWord = new Map<string, DailyScoreStatsRow[]>()
  for (const stat of preload.stats) {
    statsByWord.set(stat.wordId, [...(statsByWord.get(stat.wordId) ?? []), stat])
  }
  const typingByWord = new Map<string, DailyScoreTypingRow[]>()
  for (const stat of preload.typingStats) {
    typingByWord.set(stat.wordId, [...(typingByWord.get(stat.wordId) ?? []), stat])
  }
  const dailyByWord = new Map<string, DailyWordReview[]>()
  for (const row of preload.dailyRows) {
    const list = dailyByWord.get(row.wordId)
    if (list) list.push(row)
    else dailyByWord.set(row.wordId, [row])
  }

  const opsByKey = new Map<
    string,
    { wordId: string; type: string; data: ReturnType<typeof nextScoreColumns> }
  >()

  for (const row of pending) {
    if (row.skill === 'typing') continue
    const outcome = gradeDailyReview(row.firstTryCorrect, row.lastCorrect).name
    const typingRow = RECOGNIZE_SKILLS.includes(row.skill)
      ? (dailyByWord.get(row.wordId) ?? []).find(r => r.skill === 'typing' && r.date === row.date)
      : undefined
    // 与 creditedByTypingInTx 一致：拼读当天已经给认读记过分时，认读不再重复涨。
    if (outcome !== 'again' && hasRecognizedCredit(typingRow?.modeStats)) continue
    const key = `${row.wordId}:${row.skill}`
    const stats = statsByWord.get(row.wordId) ?? []
    const existing = stats.find(stat => stat.type === row.skill)
    const data = nextScoreColumns(scoreStateOf(existing), outcome, row.correctCount, activityWeight(row.skill))
    if (existing) {
      existing.score = data.score
      existing.scoreSuccesses = data.scoreSuccesses
      existing.wrongStreak = data.wrongStreak
    } else {
      stats.push({ wordId: row.wordId, type: row.skill, practiceCount: 0, ...data })
      statsByWord.set(row.wordId, stats)
    }
    // 同一 word×skill 若有多天待结算行，后面的 data 已包含前面累加后的状态，只保留最后一条。
    opsByKey.set(key, { wordId: row.wordId, type: row.skill, data })
  }

  const ops = [...opsByKey.values()]
  if (ops.length > 0) {
    const statValues = ops.map(
      op =>
        Prisma.sql`(${learnerId}, ${op.wordId}, ${op.type}, ${op.data.score}, ${op.data.scoreSuccesses}, ${op.data.wrongStreak})`
    )
    // 一条语句批量 upsert 分数列：更新只改分数字段；新建时其它列走表默认值，与逐条 create 等价。
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "zy_usr_vocabulary_stat" ("learner_id", "word_id", "type", "score", "score_successes", "wrong_streak")
      VALUES ${Prisma.join(statValues)}
      ON CONFLICT ("learner_id", "word_id", "type") DO UPDATE SET
        "score" = EXCLUDED."score",
        "score_successes" = EXCLUDED."score_successes",
        "wrong_streak" = EXCLUDED."wrong_streak"
    `)
  }

  const dirtyModes = new Set<DailyScoreTypingRow>()
  for (const row of pending) {
    if (row.skill !== 'typing') continue
    const outcome = gradeDailyReview(row.firstTryCorrect, row.lastCorrect).name
    const scored = scoredModes(row.modeStats)
    const stats = typingByWord.get(row.wordId) ?? []
    for (const [mode, attempt] of Object.entries(normalizeModeStats(row.modeStats))) {
      if (scored.includes(mode) || attempt.attempts <= 0) continue
      const existing = stats.find(stat => stat.mode === mode)
      const data = nextScoreColumns(scoreStateOf(existing), outcome, attempt.correct, activityWeight(mode))
      const next = existing ?? { wordId: row.wordId, mode, practiceCount: 0, ...data }
      if (existing) Object.assign(existing, data)
      else stats.push(next)
      dirtyModes.add(next)
    }
    typingByWord.set(row.wordId, stats)
    // 默写等需要额外推进认读 FSRS。沿用单行逻辑，返回最新认读状态供最终快照使用。
    const credited = await creditRecognitionInTx(tx, row, outcome)
    if (credited) {
      const other = (statsByWord.get(row.wordId) ?? []).filter(stat => stat.type !== 'reading')
      statsByWord.set(row.wordId, [...other, credited])
    }
  }
  if (dirtyModes.size) {
    const values = [...dirtyModes].map(stat =>
      Prisma.sql`(${learnerId}, ${stat.wordId}, ${stat.mode}, ${stat.score}, ${stat.scoreSuccesses}, ${stat.wrongStreak})`
    )
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "zy_usr_typing_mode_stat" ("learner_id", "word_id", "mode", "score", "score_successes", "wrong_streak")
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("learner_id", "word_id", "mode") DO UPDATE SET
        "score" = EXCLUDED."score",
        "score_successes" = EXCLUDED."score_successes",
        "wrong_streak" = EXCLUDED."wrong_streak"
    `)
  }

  await tx.dailyWordReview.updateMany({
    where: {
      learnerId,
      scoreSettledAt: null,
      OR: pending.map(row => ({ wordId: row.wordId, skill: row.skill, date: row.date }))
    },
    data: { scoreSettledAt: now }
  })

  const scoreSnapshots = wordIds.map(wordId => {
    const todayRows = (dailyByWord.get(wordId) ?? []).filter(row => row.date === today)
    return {
      wordId,
      data: buildWordScoreRefreshSnapshot(
        statsByWord.get(wordId) ?? [],
        typingByWord.get(wordId) ?? [],
        todayRows,
        today
      ).data
    }
  })
  if (scoreSnapshots.length > 0) {
    const scoreValues = scoreSnapshots.map(
      snap =>
        Prisma.sql`(${learnerId}, ${snap.wordId}, ${snap.data.score}, ${snap.data.recognizeScore}, ${snap.data.writeScore}, ${snap.data.typingScore}, ${snap.data.todayScore}, ${snap.data.todayDate}, ${snap.data.practiced}, NOW())`
    )
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "zy_usr_word_score" ("learner_id", "word_id", "score", "recognize_score", "write_score", "typing_score", "today_score", "today_date", "practiced", "updated_at")
      VALUES ${Prisma.join(scoreValues)}
      ON CONFLICT ("learner_id", "word_id") DO UPDATE SET
        "score" = EXCLUDED."score",
        "recognize_score" = EXCLUDED."recognize_score",
        "write_score" = EXCLUDED."write_score",
        "typing_score" = EXCLUDED."typing_score",
        "today_score" = EXCLUDED."today_score",
        "today_date" = EXCLUDED."today_date",
        "practiced" = EXCLUDED."practiced",
        "updated_at" = EXCLUDED."updated_at"
    `)
  }
}

/**
 * 重新计算并缓存一个词的峰值：
 * - 词级峰值来自各技能 stat 的 score（每天结算一次，不随时间衰减）；
 * - 今日分来自当天的 daily_word_review.daily_score（按次更新）。
 */
export async function refreshWordScoreInTx(
  tx: Tx,
  learnerId: string,
  wordId: string,
  now: Date = new Date()
): Promise<{ breakdown: WordScoreBreakdown; todayScore: number }> {
  const today = todayKey(now)
  const [stats, typingStats, dailyRows] = await Promise.all([
    tx.vocabularyStat.findMany({ where: { learnerId, wordId } }),
    tx.typingModeStat.findMany({ where: { learnerId, wordId } }),
    tx.dailyWordReview.findMany({ where: { learnerId, wordId, date: today } })
  ])

  const snapshot = buildWordScoreRefreshSnapshot(stats, typingStats, dailyRows, today)
  const data = snapshot.data

  await tx.wordScore.upsert({
    where: { learnerId_wordId: { learnerId, wordId } },
    create: { learnerId, wordId, ...data },
    update: data
  })

  return { breakdown: snapshot.breakdown, todayScore: snapshot.todayScore }
}

export interface WordScoreSnapshot {
  wordId: string
  score: number
  recognizeScore: number
  writeScore: number
  typingScore: number
  todayScore: number
  todayDate: string
  practiced: boolean
}

/** 批量读取词级峰值缓存，供词汇图鉴/列表拼接。 */
export async function loadWordScoreMap(
  learnerId: string,
  wordIds: string[]
): Promise<Map<string, WordScoreSnapshot>> {
  if (!wordIds.length) return new Map()
  const rows = await prisma.wordScore.findMany({
    where: { learnerId, wordId: { in: wordIds } }
  })
  return new Map(rows.map(row => [
    row.wordId,
    {
      wordId: row.wordId,
      score: row.score,
      recognizeScore: row.recognizeScore,
      writeScore: row.writeScore,
      typingScore: row.typingScore,
      todayScore: row.todayScore,
      todayDate: row.todayDate,
      practiced: row.practiced
    }
  ]))
}

/** 批量算每个词距下次复习几天和当前有效电量，和练习页待复习用同一份记忆数据。 */
export async function loadDueInDays(learnerId: string, wordIds: string[]): Promise<Map<string, DueDays>> {
  if (!wordIds.length) return new Map()
  const today = todayKey()
  const where = { learnerId, wordId: { in: wordIds } }
  const select = {
    wordId: true,
    score: true,
    practiceCount: true,
    due: true,
    lastReview: true,
    lastPractice: true,
    recentLapse: true,
    stability: true,
    difficulty: true,
    reps: true,
    lapses: true,
    fsrsState: true,
    learningSteps: true,
    scheduledDays: true
  } as const
  const [stats, typing, rows] = await Promise.all([
    prisma.vocabularyStat.findMany({ where, select: { ...select, type: true } }),
    prisma.typingModeStat.findMany({ where, select: { ...select, mode: true } }),
    prisma.dailyWordReview.findMany({
      where: { ...where, date: today },
      select: { wordId: true, skill: true, attempts: true, lastCorrect: true }
    })
  ])
  const byWord = new Map<string, DueStatRow[]>()
  const add = (wordId: string, row: DueStatRow) => byWord.set(wordId, [...(byWord.get(wordId) ?? []), row])
  for (const stat of stats) add(stat.wordId, { ...stat, skill: stat.type })
  for (const stat of typing) add(stat.wordId, { ...stat, skill: stat.mode })
  return new Map(
    wordIds.map(id => [id, dueInDays(byWord.get(id) ?? [], rows.filter(row => row.wordId === id), today)])
  )
}

export interface WordScoreEntry {
  wordId: string
  word: string
  meaning: string
  score: number
  label: string
  recognizeScore: number
  writeScore: number
  typingScore: number
  todayScore: number
  practiced: boolean
  updatedAt: Date
  battery: number | null
  dueInDays: number | null
  recognizeDueInDays: number | null
  writeDueInDays: number | null
}

export interface WordScoreSummary {
  totalScore: number
  todayScore: number
  practicedWords: number
  todayWords: number
  masteredWords: number
  bands: {
    mastered: number
    proficient: number
    familiar: number
    understanding: number
    weak: number
  }
}

/** 知语分 = 已学单词词级峰值之和（只增不减）；今日分 = 今天各词当日得分之和。 */
export async function getWordScoreSummary(
  learnerId: string,
  now: Date = new Date()
): Promise<WordScoreSummary> {
  const today = todayKey(now)
  const [total, todayAgg, mastered, bandMastered, proficient, familiar, understanding, weak] = await Promise.all([
    prisma.wordScore.aggregate({
      where: { learnerId, practiced: true },
      _sum: { score: true },
      _count: { _all: true }
    }),
    prisma.wordScore.aggregate({
      where: { learnerId, todayDate: today },
      _sum: { todayScore: true },
      _count: { _all: true }
    }),
    // 掌握口径：峰值 ≥ 80（熟练及以上）。
    prisma.wordScore.count({ where: { learnerId, practiced: true, score: { gte: 80 } } }),
    prisma.wordScore.count({ where: { learnerId, practiced: true, score: { gte: 90 } } }),
    prisma.wordScore.count({ where: { learnerId, practiced: true, score: { gte: 80, lt: 90 } } }),
    prisma.wordScore.count({ where: { learnerId, practiced: true, score: { gte: 70, lt: 80 } } }),
    prisma.wordScore.count({ where: { learnerId, practiced: true, score: { gte: 60, lt: 70 } } }),
    prisma.wordScore.count({ where: { learnerId, practiced: true, score: { lt: 60 } } })
  ])

  return {
    totalScore: total._sum.score ?? 0,
    todayScore: todayAgg._sum.todayScore ?? 0,
    practicedWords: total._count._all,
    todayWords: todayAgg._count._all,
    masteredWords: mastered,
    bands: { mastered: bandMastered, proficient, familiar, understanding, weak }
  }
}

export interface WordScoreListOptions {
  limit?: number
  offset?: number
  search?: string
  ids?: string[]
}

export async function getWordScoreList(
  learnerId: string,
  options: WordScoreListOptions = {}
): Promise<{ words: WordScoreEntry[]; total: number }> {
  const limit = Math.max(1, Math.min(200, options.limit ?? 50))
  const offset = Math.max(0, options.offset ?? 0)
  const search = options.search?.trim()
  const ids = options.ids ?? []

  const where: Prisma.WordScoreWhereInput = {
    learnerId,
    ...(ids.length > 0 ? { wordId: { in: ids } } : { practiced: true }),
    ...(search && ids.length === 0
      ? {
          word: {
            OR: [
              { word: { contains: search, mode: 'insensitive' } },
              { meaning: { contains: search, mode: 'insensitive' } }
            ]
          }
        }
      : {})
  }

  const [rows, total] = await Promise.all([
    prisma.wordScore.findMany({
      where,
      orderBy: [{ score: 'asc' }, { wordId: 'asc' }],
      skip: offset,
      take: limit,
      include: { word: { select: { word: true, meaning: true } } }
    }),
    prisma.wordScore.count({ where })
  ])

  const today = todayKey()
  const due = await loadDueInDays(learnerId, rows.map(row => row.wordId))

  return {
    total,
    words: rows.map(row => mapWordScoreListRow(row, today, due.get(row.wordId)))
  }
}
