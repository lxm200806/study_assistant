import { Prisma, type DailyWordReview } from '@prisma/client'
import prisma from '../prisma/client'
import { todayKey } from '../utils/date-key'
import { gradeDailyReview } from './screening-logic'
import { normalizeModeStats, type ModeStats } from './mode-stats'
import {
  applyScoreOutcome,
  composeWordScore,
  EMPTY_WORD_SCORE_STATE,
  scoreLabel,
  type ScoreOutcome,
  type WordScoreBreakdown,
  type WordScoreState
} from './word-score'

type Tx = Prisma.TransactionClient

const TYPING_MODES = ['follow', 'self', 'recall', 'dictation'] as const

interface ScoreColumns {
  score: number
  scoreSuccesses: number
  wrongStreak: number
  wrongStreakHigh: boolean
}

function scoreStateOf(row: ScoreColumns | null | undefined): WordScoreState {
  if (!row) return { ...EMPTY_WORD_SCORE_STATE }
  return {
    score: row.score,
    scoreSuccesses: row.scoreSuccesses,
    wrongStreak: row.wrongStreak,
    wrongStreakHigh: row.wrongStreakHigh
  }
}

function nextScoreColumns(state: WordScoreState, outcome: ScoreOutcome): ScoreColumns {
  const next = applyScoreOutcome(state, outcome)
  return {
    score: next.score,
    scoreSuccesses: next.scoreSuccesses,
    wrongStreak: next.wrongStreak,
    wrongStreakHigh: next.wrongStreakHigh
  }
}

function attempted(row: { practiceCount: number } | null | undefined): boolean {
  return (row?.practiceCount ?? 0) > 0
}

function dailyAttempted(row: DailyWordReview | undefined): boolean {
  return (row?.attempts ?? 0) > 0
}

/**
 * 把一条日聚合记录结算为「终身掌握分」事件（每个 word×skill×date 只做一次）。
 * 拼读按 mode_stats 逐模式记分；认读四技能直接记到 VocabularyStat。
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
    for (const mode of Object.keys(modes) as Array<keyof ModeStats>) {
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
      const data = nextScoreColumns(scoreStateOf(existing), outcome)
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
  } else {
    const existing = await tx.vocabularyStat.findUnique({
      where: {
        learnerId_wordId_type: {
          learnerId: row.learnerId,
          wordId: row.wordId,
          type: row.skill
        }
      }
    })
    const data = nextScoreColumns(scoreStateOf(existing), outcome)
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

/**
 * 重新计算并缓存一个词的综合分：
 * - 终身分来自各技能 stat 的 score（每天结算一次）；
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

  const statByType = new Map(stats.map(row => [row.type, row]))
  const typingByMode = new Map(typingStats.map(row => [row.mode, row]))
  const reading = statByType.get('reading')
  const listening = statByType.get('listening')
  const writing = statByType.get('writing')

  const breakdown = composeWordScore({
    reading: { score: reading?.score ?? 0, practiced: attempted(reading) },
    listening: { score: listening?.score ?? 0, practiced: attempted(listening) },
    writing: { score: writing?.score ?? 0, practiced: attempted(writing) },
    typing: {
      follow: typingByMode.get('follow')?.score ?? 0,
      self: typingByMode.get('self')?.score ?? 0,
      recall: typingByMode.get('recall')?.score ?? 0,
      dictation: typingByMode.get('dictation')?.score ?? 0,
      practiced: TYPING_MODES.some(mode => attempted(typingByMode.get(mode)))
    }
  })

  const dailyBySkill = new Map(dailyRows.map(row => [row.skill, row]))
  const dailyReading = dailyBySkill.get('reading')
  const dailyListening = dailyBySkill.get('listening')
  const dailyWriting = dailyBySkill.get('writing')
  const dailyTyping = dailyBySkill.get('typing')
  const todayBreakdown = composeWordScore({
    reading: { score: dailyReading?.dailyScore ?? 0, practiced: dailyAttempted(dailyReading) },
    listening: { score: dailyListening?.dailyScore ?? 0, practiced: dailyAttempted(dailyListening) },
    writing: { score: dailyWriting?.dailyScore ?? 0, practiced: dailyAttempted(dailyWriting) },
    typing: dailyTyping
      ? { recall: dailyTyping.dailyScore, practiced: dailyAttempted(dailyTyping) }
      : null
  })
  const hasToday = dailyRows.some(row => dailyAttempted(row))
  const todayScore = hasToday ? todayBreakdown.overall : 0

  const practiced = breakdown.recognizePracticed || breakdown.writePracticed
  const data = {
    score: breakdown.overall,
    recognizeScore: breakdown.recognize,
    writeScore: breakdown.write,
    typingScore: breakdown.typing,
    todayScore,
    todayDate: hasToday ? today : '',
    practiced
  }

  await tx.wordScore.upsert({
    where: { learnerId_wordId: { learnerId, wordId } },
    create: { learnerId, wordId, ...data },
    update: data
  })

  return { breakdown, todayScore }
}

/** 闪记没过：把拼写相关分数压到 60 分以下，下次从跟写开始。 */
const SPELL_FAIL_SCORE = 50

export async function dropSpellingScoreInTx(
  tx: Tx,
  learnerId: string,
  wordId: string
): Promise<void> {
  const modes = await tx.typingModeStat.findMany({ where: { learnerId, wordId } })
  for (let i = 0; i < modes.length; i++) {
    const row = modes[i]
    if (row.score <= SPELL_FAIL_SCORE) continue
    await tx.typingModeStat.update({
      where: { learnerId_wordId_mode: { learnerId, wordId, mode: row.mode } },
      data: { score: SPELL_FAIL_SCORE }
    })
  }
  const writing = await tx.vocabularyStat.findUnique({
    where: { learnerId_wordId_type: { learnerId, wordId, type: 'writing' } }
  })
  if (writing != null && writing.score > SPELL_FAIL_SCORE) {
    await tx.vocabularyStat.update({
      where: { learnerId_wordId_type: { learnerId, wordId, type: 'writing' } },
      data: { score: SPELL_FAIL_SCORE }
    })
  }
  await refreshWordScoreInTx(tx, learnerId, wordId)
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

/** 批量读取词级分数缓存，供词汇图鉴/列表拼接。 */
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

/** 知语分 = 已学单词综合分之和；今日分 = 今天各词当日得分之和。 */
export async function getWordScoreSummary(
  learnerId: string,
  now: Date = new Date()
): Promise<WordScoreSummary> {
  const today = todayKey(now)
  const [total, todayAgg, mastered, proficient, familiar, understanding, weak] = await Promise.all([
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
    bands: { mastered, proficient, familiar, understanding, weak }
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

  return {
    total,
    words: rows.map(row => ({
      wordId: row.wordId,
      word: row.word.word,
      meaning: row.word.meaning,
      score: row.score,
      label: scoreLabel(row.score),
      recognizeScore: row.recognizeScore,
      writeScore: row.writeScore,
      typingScore: row.typingScore,
      // 今日分只在 today_date 等于今天时有效，避免跨天残留。
      todayScore: row.todayDate === today ? row.todayScore : 0,
      practiced: row.practiced,
      updatedAt: row.updatedAt
    }))
  }
}
