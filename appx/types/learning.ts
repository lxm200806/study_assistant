export type MeaningType = 'chinese' | 'english'
export type SkillType = 'listening' | 'speaking' | 'reading' | 'writing'
export type SessionMode = 'coverage' | 'smart' | 'weak' | 'review' | 'unit' | 'screen'

export interface Book {
  id: string
  code: string
  name: string
  description: string
  level: string
  wordCount: number
  isFree?: boolean
}

export interface BookProgress {
  bookCode: string
  wordCount: number
  practicedCount: number
  coverageRate: number
  cycleRemaining: number
  cyclePracticedCount: number
}

export interface DueCount {
  dueCount: number
  overdueCount: number
}

export interface SkillStat {
  total: number
  mastered: number
  avgMastery: number
}

export interface ServerStats {
  listening: SkillStat
  speaking: SkillStat
  reading: SkillStat
  writing: SkillStat
}

export interface DailyStats {
  date: string
  wordCount: number
  goal: number
  streak: number
  progress: number
}

export interface StudySettings {
  wordsPerGroup: number
  groupCount: number
  sessionMode: SessionMode
}
