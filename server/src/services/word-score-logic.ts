import type { Prisma } from '@prisma/client'
import { normalizeModeStats } from './mode-stats'
import {
  applyScoreOutcome,
  composeWordScore,
  EMPTY_WORD_SCORE_STATE,
  recalledInTyping,
  scoreLabel,
  type ScoreOutcome,
  type WordScoreBreakdown,
  type WordScoreState
} from './word-score'
import { todayKey } from '../utils/date-key'

export interface ScoreColumns {
  score: number
  scoreSuccesses: number
  wrongStreak: number
}

export function scoreStateOf(row: ScoreColumns | null | undefined): WordScoreState {
  if (!row) return { ...EMPTY_WORD_SCORE_STATE }
  return {
    score: row.score,
    scoreSuccesses: row.scoreSuccesses,
    wrongStreak: row.wrongStreak
  }
}

export function nextScoreColumns(
  state: WordScoreState,
  outcome: ScoreOutcome,
  stability: number,
  max?: number
): ScoreColumns {
  return applyScoreOutcome(state, outcome, stability, max)
}

export interface DueStatRow {
  /** VocabularyStat.type 或拼读 mode */
  skill: string
  practiceCount: number
  due: Date | null
  lastReview: Date | null
  recentLapse: boolean
}

export interface DueDays {
  /** 认读、拼写里较早到期的一项 */
  all: number | null
  recognize: number | null
  write: number | null
  /** 电量 0–100，取较早到期那一项：刚复习完满格，到期见底 */
  charge: number | null
}

const RECOGNIZE_SKILLS = ['reading', 'listening']
const TYPING_SKILLS = ['follow', 'self', 'recall', 'dictation']
const DAY_MS = 86_400_000

interface DueState {
  days: number
  charge: number
}

/**
 * 距下次复习还有几天（0＝现在该复习）和剩余电量，没练过为 null。
 * 认读和拼写各看最近一次复习的那个技能（和练习页的待复习一致）；当天最后一次答错的直接算到期。
 */
export function dueInDays(
  stats: readonly DueStatRow[],
  todayRows: ReadonlyArray<{ skill: string; attempts: number; lastCorrect: boolean }>,
  today: string
): DueDays {
  const latest = (skills: string[]) =>
    stats
      .filter(row => skills.includes(row.skill) && row.practiceCount > 0 && row.due)
      .sort((a, b) => (b.lastReview?.getTime() ?? 0) - (a.lastReview?.getTime() ?? 0))[0]
  const dayOf = (date: Date) => Date.parse(todayKey(date))
  const state = (row: DueStatRow | undefined, todaySkills: string[]): DueState | null => {
    const dueNow = { days: 0, charge: 0 }
    if (todayRows.some(r => todaySkills.includes(r.skill) && r.attempts > 0 && !r.lastCorrect)) return dueNow
    if (!row) return null
    if (row.recentLapse) return dueNow
    const days = Math.round((dayOf(row.due!) - Date.parse(today)) / DAY_MS)
    if (days <= 0) return dueNow
    const interval = row.lastReview ? Math.round((dayOf(row.due!) - dayOf(row.lastReview)) / DAY_MS) : days
    return { days, charge: Math.min(100, Math.round((days / Math.max(1, interval)) * 100)) }
  }
  const recognize = state(latest(RECOGNIZE_SKILLS), RECOGNIZE_SKILLS)
  // 只有写作记录、没有拼读记录时，用 writing。
  const write = state(latest(TYPING_SKILLS) ?? latest(['writing']), ['typing', 'writing'])
  const next = [recognize, write]
    .filter((value): value is DueState => value != null)
    .sort((a, b) => a.days - b.days || a.charge - b.charge)[0]
  return {
    all: next?.days ?? null,
    recognize: recognize?.days ?? null,
    write: write?.days ?? null,
    charge: next?.charge ?? null
  }
}
export function attempted(row: { practiceCount: number } | null | undefined): boolean {
  return (row?.practiceCount ?? 0) > 0
}

export function dailyAttempted(row: { attempts: number } | null | undefined): boolean {
  return (row?.attempts ?? 0) > 0
}

export interface WordScoreStatRow {
  type: string
  score: number
  practiceCount: number
}

export interface WordScoreTypingRow {
  mode: string
  score: number
  practiceCount: number
}

export interface WordScoreDailyRow {
  skill: string
  dailyScore: number
  attempts: number
  modeStats?: Prisma.JsonValue
}

export interface WordScoreCacheData {
  score: number
  recognizeScore: number
  writeScore: number
  typingScore: number
  todayScore: number
  todayDate: string
  practiced: boolean
}

export interface WordScoreRefreshSnapshot {
  breakdown: WordScoreBreakdown
  todayScore: number
  practiced: boolean
  data: WordScoreCacheData
}

/**
 * 由技能统计、拼读模式统计与当天日聚合算出要写入 WordScore 缓存的快照：
 * - 终身分来自各技能 stat 的 score；今日分来自当天的 dailyScore（仅当天有效）。
 */
export function buildWordScoreRefreshSnapshot(
  stats: WordScoreStatRow[],
  typingStats: WordScoreTypingRow[],
  dailyRows: WordScoreDailyRow[],
  today: string
): WordScoreRefreshSnapshot {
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
      practiced: ['follow', 'self', 'recall', 'dictation'].some(mode =>
        attempted(typingByMode.get(mode))
      )
    }
  })

  const dailyBySkill = new Map(dailyRows.map(row => [row.skill, row]))
  const dailyReading = dailyBySkill.get('reading')
  const dailyListening = dailyBySkill.get('listening')
  const dailyWriting = dailyBySkill.get('writing')
  const dailyTyping = dailyBySkill.get('typing')
  const typingToday = dailyTyping?.dailyScore ?? 0
  const todayModes = normalizeModeStats(dailyTyping?.modeStats)
  const modeNames = Object.keys(todayModes)
  // 今天默写等拼对了，今日认读也算上。
  const recalled = recalledInTyping(todayModes) && typingToday > 0
  const todayBreakdown = composeWordScore({
    reading: {
      score: Math.max(dailyReading?.dailyScore ?? 0, recalled ? typingToday : 0),
      practiced: dailyAttempted(dailyReading) || recalled
    },
    listening: { score: dailyListening?.dailyScore ?? 0, practiced: dailyAttempted(dailyListening) },
    writing: { score: dailyWriting?.dailyScore ?? 0, practiced: dailyAttempted(dailyWriting) },
    typing: dailyTyping
      ? {
          ...Object.fromEntries((modeNames.length ? modeNames : ['recall']).map(mode => [mode, typingToday])),
          practiced: dailyAttempted(dailyTyping)
        }
      : null
  })
  const hasToday = dailyRows.some(row => dailyAttempted(row))
  const todayScore = hasToday ? todayBreakdown.overall : 0

  const practiced = breakdown.recognizePracticed || breakdown.writePracticed
  return {
    breakdown,
    todayScore,
    practiced,
    data: {
      score: breakdown.overall,
      recognizeScore: breakdown.recognize,
      writeScore: breakdown.write,
      typingScore: breakdown.typing,
      todayScore,
      todayDate: hasToday ? today : '',
      practiced
    }
  }
}

export interface WordScoreListSourceRow {
  wordId: string
  score: number
  recognizeScore: number
  writeScore: number
  typingScore: number
  todayScore: number
  todayDate: string
  practiced: boolean
  updatedAt: Date
  word: { word: string; meaning: string }
}

export function mapWordScoreListRow(row: WordScoreListSourceRow, today: string, due?: DueDays) {
  return {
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
    updatedAt: row.updatedAt,
    dueInDays: due?.all ?? null,
    recognizeDueInDays: due?.recognize ?? null,
    writeDueInDays: due?.write ?? null,
    charge: due?.charge ?? null
  }
}
