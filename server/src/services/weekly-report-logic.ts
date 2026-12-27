import { addDaysToKey } from '../utils/date-key'

/**
 * 家长周报纯逻辑：自然周（周一到周日），由每日学习记录和每日单词作答汇总。
 * - 真正记住：本周复习时第一次就答对、且本周没有卡住的词。
 * - 卡住：本周答错两次以上，或最后一次仍没答对。
 */

export const WEEK_GOAL_DAYS = 4
export const STUCK_LIMIT = 10

export function weekStartOf(key: string): string {
  const [year, month, day] = key.split('-').map(Number)
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  return addDaysToKey(key, -((weekday + 6) % 7))
}

export interface WeekLog {
  date: string
  wordCount: number
  phraseCount: number
  durationMs: number
}

export interface WeekReview {
  date: string
  wordId: string
  attempts: number
  correctCount: number
  firstTryCorrect: boolean
  lastCorrect: boolean
  wasReview: boolean
  /** 快速筛选写的新词行带结算时间，不算本周新学 */
  settledAt: Date | null
  updatedAt: Date
}

export interface WeekSummary {
  activeDays: number
  minutes: number
  newWords: number
  remembered: number
  practicedWords: number
  /** 没有作答时为 null */
  accuracy: number | null
}

export interface StuckWord {
  wordId: string
  wrong: number
}

export interface WeekDay {
  date: string
  words: number
  minutes: number
}

export function stuckWords(reviews: readonly WeekReview[]): StuckWord[] {
  const byWord = new Map<string, { wrong: number; latest: WeekReview }>()
  for (const row of reviews) {
    const entry = byWord.get(row.wordId)
    const wrong = (entry?.wrong ?? 0) + Math.max(0, row.attempts - row.correctCount)
    const latest = !entry || row.updatedAt > entry.latest.updatedAt ? row : entry.latest
    byWord.set(row.wordId, { wrong, latest })
  }
  return [...byWord.entries()]
    .filter(([, value]) => value.wrong >= 2 || !value.latest.lastCorrect)
    .sort((a, b) => b[1].wrong - a[1].wrong || b[1].latest.updatedAt.getTime() - a[1].latest.updatedAt.getTime())
    .map(([wordId, value]) => ({ wordId, wrong: value.wrong }))
}

export function summarizeWeek(
  weekStart: string,
  logs: readonly WeekLog[],
  reviews: readonly WeekReview[]
): { summary: WeekSummary; stuck: StuckWord[]; days: WeekDay[] } {
  const dates = Array.from({ length: 7 }, (_, i) => addDaysToKey(weekStart, i))
  const inWeek = new Set(dates)
  const weekReviews = reviews.filter(row => inWeek.has(row.date) && row.attempts > 0)
  // 同一天可能有多条（认读记在每日记录，拼写记在拼写场次），按天累加
  const logByDate = new Map<string, { words: number; durationMs: number }>()
  for (const log of logs) {
    if (!inWeek.has(log.date)) continue
    const day = logByDate.get(log.date) ?? { words: 0, durationMs: 0 }
    day.words += log.wordCount + log.phraseCount
    day.durationMs += log.durationMs
    logByDate.set(log.date, day)
  }
  const reviewedDates = new Set(weekReviews.map(row => row.date))

  const stuck = stuckWords(weekReviews)
  const stuckIds = new Set(stuck.map(item => item.wordId))
  const distinct = (match: (row: WeekReview) => boolean) =>
    new Set(weekReviews.filter(match).map(row => row.wordId))
  const remembered = distinct(row => row.wasReview && row.firstTryCorrect)
  const attempts = weekReviews.reduce((sum, row) => sum + row.attempts, 0)
  const correct = weekReviews.reduce((sum, row) => sum + row.correctCount, 0)

  const days = dates.map(date => {
    const log = logByDate.get(date)
    return {
      date,
      words: distinct(row => row.date === date).size,
      minutes: Math.round((log?.durationMs ?? 0) / 60000)
    }
  })
  const activeDays = dates.filter(date => {
    const log = logByDate.get(date)
    return reviewedDates.has(date) || (log != null && log.words + log.durationMs > 0)
  }).length

  return {
    summary: {
      activeDays,
      minutes: Math.round(dates.reduce((sum, date) => sum + (logByDate.get(date)?.durationMs ?? 0), 0) / 60000),
      newWords: distinct(row => !row.wasReview && row.settledAt == null).size,
      remembered: [...remembered].filter(id => !stuckIds.has(id)).length,
      practicedWords: distinct(() => true).size,
      accuracy: attempts > 0 ? Math.round((correct / attempts) * 100) : null
    },
    stuck,
    days
  }
}

export interface WeekAdvice {
  type: 'start' | 'dictation' | 'more_days' | 'keep'
  text: string
  wordIds: string[]
}

/** 每周只给家长一件要做的事。 */
export function weekAdvice(summary: WeekSummary, stuck: readonly StuckWord[]): WeekAdvice {
  if (summary.practicedWords === 0 && summary.activeDays === 0) {
    return { type: 'start', text: '这周还没有练习。陪孩子先做一组认读练习。', wordIds: [] }
  }
  if (stuck.length > 0) {
    const wordIds = stuck.slice(0, STUCK_LIMIT).map(item => item.wordId)
    return { type: 'dictation', text: `陪孩子听写这 ${wordIds.length} 个卡住的词。`, wordIds }
  }
  if (summary.activeDays < WEEK_GOAL_DAYS) {
    return {
      type: 'more_days',
      text: `这周练了 ${summary.activeDays} 天。和孩子约好每周至少 ${WEEK_GOAL_DAYS} 天，每次十分钟就够。`,
      wordIds: []
    }
  }
  return { type: 'keep', text: '这周节奏很好，夸夸孩子，下周保持。', wordIds: [] }
}
