import {
  applyScoreOutcome,
  composeWordScore,
  EMPTY_WORD_SCORE_STATE,
  scoreLabel,
  type ScoreOutcome,
  type WordScoreBreakdown,
  type WordScoreState
} from './word-score'

export interface ScoreColumns {
  score: number
  scoreSuccesses: number
  wrongStreak: number
  wrongStreakHigh: boolean
}

export function scoreStateOf(row: ScoreColumns | null | undefined): WordScoreState {
  if (!row) return { ...EMPTY_WORD_SCORE_STATE }
  return {
    score: row.score,
    scoreSuccesses: row.scoreSuccesses,
    wrongStreak: row.wrongStreak,
    wrongStreakHigh: row.wrongStreakHigh
  }
}

export function nextScoreColumns(state: WordScoreState, outcome: ScoreOutcome): ScoreColumns {
  const next = applyScoreOutcome(state, outcome)
  return {
    score: next.score,
    scoreSuccesses: next.scoreSuccesses,
    wrongStreak: next.wrongStreak,
    wrongStreakHigh: next.wrongStreakHigh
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

export function mapWordScoreListRow(row: WordScoreListSourceRow, today: string) {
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
    updatedAt: row.updatedAt
  }
}
