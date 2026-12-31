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
  /** 总条目数（单词 + 短语）。 */
  wordCount: number
  singleWordCount?: number
  phraseCount?: number
  isFree?: boolean
}

export interface BookProgress {
  bookCode: string
  /** 总条目数（单词 + 短语）。 */
  wordCount: number
  singleWordCount?: number
  phraseCount?: number
  practicedCount: number
  practicedSingleWordCount?: number
  practicedPhraseCount?: number
  coverageRate: number
  cycleRemaining: number
  cyclePracticedCount: number
}

/** 学习者词书偏好（服务端按 learner 保存） */
export interface BookPreferences {
  activeBookCode: string
  unitBookCode: string
  dailyNewWordTarget: number
}

export interface DueCount {
  dueCount: number
  overdueCount: number
}

export interface SkillStat {
  total: number
  mastered: number
  avgMastery: number
  phraseTotal?: number
  phraseMastered?: number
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
  phraseCount?: number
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
  /** 单词 / 短语 */
  kind?: 'word' | 'phrase'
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
  /** 智能推荐返回：当前技能练过没有。 */
  practiced?: boolean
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
  newLimitReached?: boolean
  todayNewWords?: number
  dailyNewTarget?: number
  todayStatus?: 'continue_new_words' | 'priority_review' | 'today_goal_completed' | 'today_complete'
}

export interface BookUnitMeta {
  id: string
  title: string
  /** 总条目数（单词 + 短语）。 */
  wordCount: number
  singleWordCount?: number
  phraseCount?: number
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
  zhidou?: { balance: number; canPlay: boolean; member: boolean } | null
}

