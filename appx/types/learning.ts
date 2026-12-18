import type { WordPronunciationView, WordSyllablesView } from './map'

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

/** 学习者词书偏好（服务端按 learner 保存） */
export interface BookPreferences {
  activeBookCode: string
  unitBookCode: string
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

export interface WordExampleItem {
  en: string
  zh?: string
  role?: string
  source?: string
}

export interface Vocabulary {
  id: string
  word: string
  meaning: string
  phonetic?: string
  phoneticUk?: string
  phoneticUs?: string
  syllables?: WordSyllablesView
  pronunciation?: WordPronunciationView
  englishMeaning?: string
  example?: string
  examples?: string[]
  exampleItems?: WordExampleItem[]
  image?: string
  visual?: boolean
  senseLabel?: string
  senseKey?: string
  /** 展示词形（May / Monday / YouTube）；空则用 word。 */
  display?: string
  /** 专有名词/语义类别。 */
  wordClass?: string
  cefr?: string
  topics?: string[]
  tags?: string[]
  contentType?: string
}

export interface SessionUnitMeta {
  id: string
  name?: string
}

export interface BookSessionData {
  words: Vocabulary[]
  progress: BookProgress | null
  mode?: string
  sessionToken?: string
  unit?: SessionUnitMeta | null
}

export interface BookUnitMeta {
  id: string
  title: string
  wordCount: number
}

export interface BookUnitsData {
  book: Book
  unitCount: number
  units: BookUnitMeta[]
}

export interface BookUnitData {
  book: Book
  unit: BookUnitMeta
  words: Vocabulary[]
}

export interface PracticeResult {
  mastery?: number
  practiceCount?: number
  correctCount?: number
  due?: string
  retrievability?: number
}

