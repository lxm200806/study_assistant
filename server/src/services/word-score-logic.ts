import type { Prisma } from '@prisma/client'
import { normalizeModeStats } from './mode-stats'
import { computeRetrievability, statToCard } from './review-engine.service'
import {
  applyScoreOutcome,
  composeWordScore,
  EMPTY_WORD_SCORE_STATE,
  recalledInTyping,
  scoreLabel,
  WRITE_SHARE,
  RECOGNIZE_SHARE,
  type ScoreOutcome,
  type TypingModeName,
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
  correctCount: number,
  weight?: number
): ScoreColumns {
  return applyScoreOutcome(state, outcome, correctCount, weight)
}

/** 电量见底锚点：FSRS 到期时保持率 = request_retention = 0.9。 */
export const BATTERY_RETENTION_FLOOR = 0.9

export interface DueStatRow {
  /** VocabularyStat.type 或拼读 mode */
  skill: string
  /** 峰值电量 0–100 */
  score: number
  practiceCount: number
  due: Date | null
  lastReview: Date | null
  lastPractice: Date | null
  recentLapse: boolean
  stability: number
  difficulty: number
  reps: number
  lapses: number
  fsrsState: string
  learningSteps: number
  scheduledDays: number
}

export interface DueDays {
  /** 认读、拼写里较早到期的一项 */
  all: number | null
  recognize: number | null
  write: number | null
  /** 有效总电量 0–100（峰值 × 剩余保持率），没练过为 null */
  battery: number | null
}

const RECOGNIZE_SKILLS = ['reading', 'listening']
const TYPING_SKILLS: readonly TypingModeName[] = ['follow', 'self', 'recall', 'dictation']
const DAY_MS = 86_400_000

interface DueState {
  days: number
  battery: number
}

/**
 * 一条技能线的有效电量 = 峰值 × 剩余保持率：
 * relR = clamp((R − 0.9) / 0.1, 0, 1)，刚复习完满格、到期见底、逾期为 0。
 * R 是 FSRS 遗忘曲线当前保持率（Learning 卡 t≈0 → R≈1）。没练过为 null。
 */
export function laneBattery(row: DueStatRow | undefined, now: Date): number | null {
  if (!row || row.practiceCount <= 0) return null
  const card = statToCard(row, now)
  const r = computeRetrievability(card, now)
  const relR = Math.max(0, Math.min(1, (r - BATTERY_RETENTION_FLOOR) / (1 - BATTERY_RETENTION_FLOOR)))
  return Math.max(0, Math.min(100, Math.round(row.score * relR)))
}

/**
 * 距下次复习还有几天（0＝现在该复习）和有效总电量，没练过为 null。
 * 认读和拼写各看最近一次复习的那个技能（和练习页的待复习一致）；当天最后一次答错的直接算到期。
 */
export function dueInDays(
  stats: readonly DueStatRow[],
  todayRows: ReadonlyArray<{ skill: string; attempts: number; lastCorrect: boolean }>,
  today: string,
  now: Date = new Date()
): DueDays {
  const latest = (skills: string[]) =>
    stats
      .filter(row => skills.includes(row.skill) && row.practiceCount > 0 && row.due)
      .sort((a, b) => (b.lastReview?.getTime() ?? 0) - (a.lastReview?.getTime() ?? 0))[0]
  const dayOf = (date: Date) => Date.parse(todayKey(date))
  const wrongToday = (skills: string[]) =>
    todayRows.some(r => skills.includes(r.skill) && r.attempts > 0 && !r.lastCorrect)
  const state = (row: DueStatRow | undefined, skills: string[]): DueState | null => {
    const dueNow = { days: 0, battery: 0 }
    if (wrongToday(skills)) return dueNow
    if (!row) return null
    if (row.recentLapse) return dueNow
    const days = Math.round((dayOf(row.due!) - Date.parse(today)) / DAY_MS)
    if (days <= 0) return dueNow
    return { days, battery: laneBattery(row, now) ?? 0 }
  }

  const recognize = state(latest(RECOGNIZE_SKILLS), RECOGNIZE_SKILLS)
  // 只有写作记录、没有拼读记录时，用 writing。
  const write = state(latest(TYPING_SKILLS as unknown as string[]) ?? latest(['writing']), ['typing', 'writing'])
  const next = [recognize, write]
    .filter((value): value is DueState => value != null)
    .sort((a, b) => a.days - b.days || a.battery - b.battery)[0]

  // 有效总电量：认读 = 各线有效值取大；拼写 = writing 与各拼读模式（按权重）取大。
  // 当天答错 / 上次答错（recentLapse）的线按 0 算；practiced 判定只看有没有练过。
  const practicedRows = stats.filter(row => row.practiceCount > 0)
  const eff = (row: DueStatRow | undefined): number =>
    !row || wrongToday([row.skill]) || row.recentLapse ? 0 : laneBattery(row, now) ?? 0
  const recognizeEff = Math.max(
    0,
    ...practicedRows.filter(row => RECOGNIZE_SKILLS.includes(row.skill)).map(eff)
  )
  const writingEff = eff(practicedRows.find(row => row.skill === 'writing'))
  const typingEff = Math.max(
    0,
    ...practicedRows
      .filter(row => (TYPING_SKILLS as readonly string[]).includes(row.skill))
      .map(eff)
  )
  const recognizePracticed = practicedRows.some(row => RECOGNIZE_SKILLS.includes(row.skill))
  const writePracticed = practicedRows.some(
    row => row.skill === 'writing' || (TYPING_SKILLS as readonly string[]).includes(row.skill)
  )
  const battery =
    recognizePracticed || writePracticed
      ? Math.max(0, Math.min(100, Math.round(RECOGNIZE_SHARE * recognizeEff + WRITE_SHARE * Math.max(writingEff, typingEff))))
      : null

  return {
    all: next?.days ?? null,
    recognize: recognize?.days ?? null,
    write: write?.days ?? null,
    battery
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
 * - 词级峰值来自各技能 stat 的 score（每天结算一次，不随时间衰减）；
 * - 今日分来自当天的 dailyScore（仅当天有效）。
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
    battery: due?.battery ?? null,
    dueInDays: due?.all ?? null,
    recognizeDueInDays: due?.recognize ?? null,
    writeDueInDays: due?.write ?? null
  }
}
