import prisma from '../prisma/client'
import { WORD_TYPES } from '../types'
import { addDaysToKey, todayKey } from '../utils/date-key'
import { runSerializable } from '../prisma/tx'
import type { Prisma } from '@prisma/client'
import { getWordScoreSummary } from './word-score.service'

async function streakFromPreviousDay(
  tx: Prisma.TransactionClient,
  userId: string,
  today: string
): Promise<number> {
  const yesterday = addDaysToKey(today, -1)
  const prev = await tx.dailyStudyLog.findUnique({
    where: { learnerId_date: { learnerId: userId, date: yesterday } }
  })
  const hadStudy = prev != null && prev.wordCount + prev.phraseCount > 0
  return hadStudy && prev ? prev.streak + 1 : 1
}

/** 在调用方事务内累加当日学习量；单词和短语分开累计。 */
export async function recordDailyStudyInTx(
  tx: Prisma.TransactionClient,
  userId: string,
  wordCount: number,
  phraseCount = 0,
  now: Date = new Date()
) {
  const today = todayKey(now)
  const existing = await tx.dailyStudyLog.findUnique({
    where: { learnerId_date: { learnerId: userId, date: today } }
  })

  if (existing) {
    const hasStudyAfter = existing.wordCount + existing.phraseCount + wordCount + phraseCount > 0
    // 当天行可能先被计时/知语分快照以 streak=0 建出来；首次真正学词时补算连续天数。
    const streak = hasStudyAfter && existing.streak <= 0
      ? await streakFromPreviousDay(tx, userId, today)
      : undefined
    return tx.dailyStudyLog.update({
      where: { learnerId_date: { learnerId: userId, date: today } },
      data: {
        wordCount: { increment: wordCount },
        phraseCount: { increment: phraseCount },
        ...(streak != null ? { streak } : {})
      }
    })
  }

  const streak = await streakFromPreviousDay(tx, userId, today)

  return tx.dailyStudyLog.create({
    data: { learnerId: userId, date: today, wordCount, phraseCount, streak }
  })
}

export async function recordDailyStudy(userId: string, wordCount: number, phraseCount = 0) {
  const safe = Math.max(0, Math.floor(wordCount))
  const safePhrases = Math.max(0, Math.floor(phraseCount))
  if (safe === 0 && safePhrases === 0) {
    return prisma.dailyStudyLog.findUnique({
      where: { learnerId_date: { learnerId: userId, date: todayKey() } }
    })
  }
  return runSerializable(tx => recordDailyStudyInTx(tx, userId, safe, safePhrases))
}

export async function getDailyStats(userId: string) {
  const today = todayKey()
  const todayLog = await prisma.dailyStudyLog.findUnique({
    where: { learnerId_date: { learnerId: userId, date: today } }
  })

  const goal = 30
  const wordCount = todayLog?.wordCount || 0
  const phraseCount = todayLog?.phraseCount || 0
  const streak = todayLog?.streak || await computeStreak(userId)

  return {
    date: today,
    wordCount,
    phraseCount,
    goal,
    streak,
    progress: Math.min(100, Math.round((wordCount / goal) * 100))
  }
}

async function computeStreak(userId: string): Promise<number> {
  const logs = await prisma.dailyStudyLog.findMany({
    where: { learnerId: userId },
    orderBy: { date: 'desc' },
    take: 60
  })
  let streak = 0
  let expect = todayKey()
  for (const log of logs) {
    if (log.date !== expect || log.wordCount + log.phraseCount <= 0) break
    streak++
    expect = addDaysToKey(expect, -1)
  }
  return streak
}

export interface StudyHistoryDay {
  date: string
  wordCount: number
  phraseCount: number
  practiceScore: number
  minutes: number
  zhiyuScore: number
}

const MAX_SESSION_MS = 2 * 60 * 60 * 1000

/** 把一轮练习的用时累加到当天。超过两小时按两小时计。 */
export async function addDailyStudyDuration(userId: string, durationMs: number) {
  const safe = Math.max(0, Math.min(MAX_SESSION_MS, Math.floor(durationMs)))
  if (safe === 0) return null
  const today = todayKey()
  const existing = await prisma.dailyStudyLog.findUnique({
    where: { learnerId_date: { learnerId: userId, date: today } }
  })
  if (existing) {
    return prisma.dailyStudyLog.update({
      where: { learnerId_date: { learnerId: userId, date: today } },
      data: { durationMs: { increment: safe } }
    })
  }
  return prisma.dailyStudyLog.create({
    data: { learnerId: userId, date: today, wordCount: 0, streak: 0, durationMs: safe }
  })
}

/** 把当天的知语分（已学单词综合分之和）记到当日记录上。 */
export async function snapshotZhiyuScore(userId: string, score: number) {
  const safe = Math.max(0, Math.floor(score))
  const today = todayKey()
  const existing = await prisma.dailyStudyLog.findUnique({
    where: { learnerId_date: { learnerId: userId, date: today } }
  })
  if (existing) {
    return prisma.dailyStudyLog.update({
      where: { learnerId_date: { learnerId: userId, date: today } },
      data: { zhiyuScore: safe }
    })
  }
  return prisma.dailyStudyLog.create({
    data: {
      learnerId: userId,
      date: today,
      wordCount: 0,
      streak: 0,
      durationMs: 0,
      zhiyuScore: safe
    }
  })
}

/** 近若干天的新覆盖词数、当天得分合计，以及记下来的知语分。没有记录的日期补 0。 */
export async function getStudyHistory(userId: string, days = 30): Promise<{
  streak: number
  days: StudyHistoryDay[]
}> {
  const span = Math.max(7, Math.min(60, Math.floor(days)))
  const today = todayKey()
  const since = addDaysToKey(today, -(span - 1))
  const summary = await getWordScoreSummary(userId)
  await snapshotZhiyuScore(userId, summary.totalScore)
  const [logs, scoreRows, stats] = await Promise.all([
    prisma.dailyStudyLog.findMany({
      where: { learnerId: userId, date: { gte: since, lte: today } }
    }),
    prisma.dailyWordReview.groupBy({
      by: ['date'],
      where: { learnerId: userId, date: { gte: since, lte: today }, attempts: { gt: 0 } },
      _sum: { dailyScore: true }
    }),
    getDailyStats(userId)
  ])
  const wordsByDate = new Map(logs.map(log => [log.date, log.wordCount]))
  const phrasesByDate = new Map(logs.map(log => [log.date, log.phraseCount]))
  const scoreByDate = new Map(
    scoreRows.map(row => [row.date, row._sum.dailyScore ?? 0])
  )
  const zhiyuByDate = new Map(logs.map(log => [log.date, log.zhiyuScore]))
  const series: StudyHistoryDay[] = []
  for (let i = span - 1; i >= 0; i--) {
    const date = addDaysToKey(today, -i)
    const durationMs = logs.find(log => log.date === date)?.durationMs ?? 0
    series.push({
      date,
      wordCount: wordsByDate.get(date) ?? 0,
      phraseCount: phrasesByDate.get(date) ?? 0,
      practiceScore: scoreByDate.get(date) ?? 0,
      minutes: Math.round(durationMs / 60000),
      zhiyuScore: zhiyuByDate.get(date) ?? 0
    })
  }
  return { streak: stats.streak, days: series }
}

export async function getWeeklyReport(userId: string) {
  const since = addDaysToKey(todayKey(), -7)
  const logs = await prisma.dailyStudyLog.findMany({
    where: { learnerId: userId, date: { gte: since } },
    orderBy: { date: 'asc' }
  })

  const totalWords = logs.reduce((s, l) => s + l.wordCount, 0)
  const totalPhrases = logs.reduce((s, l) => s + l.phraseCount, 0)
  const activeDays = logs.filter(l => l.wordCount + l.phraseCount > 0).length
  const streak = logs.length ? logs[logs.length - 1].streak : 0

  const records = await prisma.trainingRecord.findMany({
    where: {
      learnerId: userId,
      type: { in: WORD_TYPES },
      createdAt: { gte: new Date(Date.now() - 7 * 86400000) }
    }
  })
  const correct = records.filter(r => r.isCorrect).length
  const accuracy = records.length ? Math.round((correct / records.length) * 100) : 0

  return {
    totalWords,
    totalPhrases,
    activeDays,
    streak,
    accuracy,
    practiceCount: records.length
  }
}
