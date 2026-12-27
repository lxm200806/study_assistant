import prisma from '../prisma/client'
import { addDaysToKey, todayKey } from '../utils/date-key'
import { getDailyStats } from './daily-study.service'
import { STUCK_LIMIT, summarizeWeek, weekAdvice, weekStartOf } from './weekly-report-logic'

/** 某一周的家长周报；week 是那一周里的任意一天，缺省或超过今天时取本周。 */
export async function getWeeklyReport(learnerId: string, week?: string, now: Date = new Date()) {
  const today = todayKey(now)
  const weekStart = weekStartOf(week && week < today ? week : today)
  const weekEnd = addDaysToKey(weekStart, 6)
  const previousStart = addDaysToKey(weekStart, -7)
  const range = { learnerId, date: { gte: previousStart, lte: weekEnd } }

  const [logs, typing, reviews, stats] = await Promise.all([
    prisma.dailyStudyLog.findMany({ where: range }),
    prisma.typingSessionLog.findMany({ where: range, select: { date: true, durationMs: true } }),
    prisma.dailyWordReview.findMany({ where: range }),
    getDailyStats(learnerId)
  ])
  const durations = [...logs, ...typing.map(row => ({ ...row, wordCount: 0, phraseCount: 0 }))]
  const current = summarizeWeek(weekStart, durations, reviews)
  const previous = summarizeWeek(previousStart, durations, reviews)
  const stuck = current.stuck.slice(0, STUCK_LIMIT)
  const words = stuck.length
    ? await prisma.vocabulary.findMany({
        where: { id: { in: stuck.map(item => item.wordId) } },
        select: { id: true, word: true, displayWord: true, meaning: true }
      })
    : []
  const wordById = new Map(words.map(word => [word.id, word]))

  return {
    weekStart,
    weekEnd,
    isCurrent: weekStart === weekStartOf(today),
    streak: stats.streak,
    current: current.summary,
    previous: previous.summary,
    days: current.days,
    stuckWords: stuck.flatMap(item => {
      const word = wordById.get(item.wordId)
      return word
        ? [{ wordId: item.wordId, word: word.displayWord || word.word, meaning: word.meaning, wrong: item.wrong }]
        : []
    }),
    advice: weekAdvice(current.summary, current.stuck)
  }
}
