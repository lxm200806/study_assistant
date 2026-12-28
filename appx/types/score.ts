export type ScoreBand = 'mastered' | 'proficient' | 'familiar' | 'understanding' | 'weak'

export interface WordScoreSummary {
  totalScore: number
  todayScore: number
  practicedWords: number
  todayWords: number
  masteredWords: number
  bands: Record<ScoreBand, number>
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
  updatedAt: string
  /** 距下次复习几天，0＝该复习了；没练过为 null */
  dueInDays: number | null
  recognizeDueInDays: number | null
  writeDueInDays: number | null
  /** 当前有效总电量 0–100；没练过为 null */
  battery: number | null
}

export interface WordScoreListData {
  summary: WordScoreSummary
  words: WordScoreEntry[]
  pagination: { total: number; limit: number; offset: number }
}

export const SCORE_BAND_LABELS: Record<ScoreBand, string> = {
  mastered: '掌握',
  proficient: '熟练',
  familiar: '熟悉',
  understanding: '了解',
  weak: '生疏'
}

export function scoreBandOf(score: number): ScoreBand {
  if (score >= 90) return 'mastered'
  if (score >= 80) return 'proficient'
  if (score >= 70) return 'familiar'
  if (score >= 60) return 'understanding'
  return 'weak'
}
