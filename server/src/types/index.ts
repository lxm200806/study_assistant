import type { WordPronunciation, WordSyllables } from '../data/vocabulary/enrichment'

export type WordType = 'listening' | 'speaking' | 'reading' | 'writing'

/** 四类学习技能；VST 等辅助测试的 VocabularyStat 行不应混入学习统计/覆盖度。 */
export const WORD_TYPES: WordType[] = ['listening', 'speaking', 'reading', 'writing']

export interface LoginDto {
  username: string
  password: string
  code?: string
}

export interface RegisterDto {
  username: string
  password: string
  phone?: string
  code?: string
}

export interface PracticeDto {
  wordId: string
  type: WordType
  isCorrect: boolean
  /** 认读学习阶段自评。不传则按原来的当天去重。 */
  familiar?: boolean
}

export interface ChatMessageDto {
  content: string
}

export interface VocabularyStat {
  wordId: string
  word: string
  meaning: string
  type: WordType
  practiceCount: number
  correctCount: number
  mastery: number
}

export interface TrainingStats {
  listening: { total: number; mastered: number }
  speaking: { total: number; mastered: number }
  reading: { total: number; mastered: number }
  writing: { total: number; mastered: number }
}

export interface TokenResponse {
  accessToken: string
  refreshToken: string
  user: {
    id: string
    username: string
    isAdmin: boolean
    hasOnboarded?: boolean
    plan?: string
    activeSubject?: string
    accountType?: string
    displayName?: string
    activeLearnerId?: string | null
    activeRole?: string
    learner?: { id: string; name: string; activeSubject?: string } | null
    children?: Array<{ id: string; name: string; activeSubject?: string }>
  }
}

export interface VocabularyExampleItem {
  en: string
  zh?: string
  role: 'basic' | 'exam' | 'sense'
  senseKey?: string
  source?: string
}

export interface Vocabulary {
  id: string
  word: string
  /** 单词 / 短语 */
  kind?: 'word' | 'phrase'
  meaning: string
  phonetic: string
  phoneticUk?: string
  phoneticUs?: string
  syllables?: WordSyllables
  pronunciation?: WordPronunciation
  image?: string
  visual?: boolean
  example?: string
  examples?: string[]
  exampleItems?: VocabularyExampleItem[]
  englishMeaning?: string
  contentType?: string
  topic?: string
  topics?: string[]
  cefr?: string
  tags?: string[]
  senseKey?: string
  senseLabel?: string
  /** 展示词形（May / Monday / YouTube）；空则用 word。 */
  display?: string
  /** 专有名词/语义类别：month | weekday | language | festival | country | place | brand | ... */
  wordClass?: string
}