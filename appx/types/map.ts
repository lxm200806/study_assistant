export type MasteryStatus = 'mastered' | 'learning' | 'unfamiliar' | 'unpracticed'

export interface MapSummary {
  mastered: number
  learning: number
  unfamiliar: number
  unpracticed: number
  practiced?: number
  coverageRate: number
}

export interface MapWordEntry {
  wordId: string
  word: string
  /** 展示词形（May / Monday / YouTube）；空则用 word。 */
  display?: string
  wordClass?: string
  meaning: string
  phonetic?: string | null
  phoneticUk?: string | null
  phoneticUs?: string | null
  topic: string | null
  mastery: number
  status: MasteryStatus
  recognize?: number | null
  write?: number | null
  skillLabel?: string
  lastPractice?: string | null
  score?: number
  scoreLabel?: string
  todayScore?: number | null
  recognizeScore?: number
  writeScore?: number
  typingScore?: number
  scorePracticed?: boolean
  /** 距下次复习几天，0＝该复习了 */
  dueInDays?: number | null
  /** 当前有效总电量 0–100（峰值 × 剩余保持率，随时间往下掉），没练过为 null */
  battery?: number | null
  /** 足迹粗主题 */
  theme?: string
  themeLabel?: string
}

export interface WordFormGroupView {
  kind: string
  label: string
  values: string[]
}

export interface WordPhraseView {
  text: string
  meanings: string[]
}

export interface WordSyllablesView {
  spelling?: string
  uk?: string
  us?: string
}

export interface PronunciationClipView {
  startMs: number
  durationMs: number
}

export interface PhonemeAudioView {
  symbol: string
  audio: string
  letterIndexes?: number[]
}

export interface WordPronunciationView {
  wordAudio?: string
  slowAudio?: string
  syllableClips?: PronunciationClipView[]
  phonemes?: PhonemeAudioView[]
}

export interface WordEnrichmentData {
  wordForms: WordFormGroupView[]
  phrases: WordPhraseView[]
  syllables: WordSyllablesView | null
  pronunciation?: WordPronunciationView | null
  // ── 词书全字段扩展（服务端超集响应，可选） ──
  display?: string
  bookCodes?: string[]
  bookLevels?: string[]
  meanings?: Array<{ pos?: string; zh?: string; en?: string | null }>
  pos?: string[]
  meaningZh?: string
  meaningEn?: string
  meaningEnSource?: string
  phonetic?: { uk?: string; us?: string; g?: string }
  syllableTypes?: string[]
  syllablePattern?: string
  examples?: Array<{ en: string; zh?: string; role?: string; source?: string }>
  story?: string
  level?: string
  topic?: string
  freq?: { rank?: number; band?: string }
  lemma?: string
  family?: string
  familyRelation?: string
  audio?: Record<string, string>
  provenance?: Record<string, string>
}

export interface MapScoreSummary {
  totalScore: number
  todayScore: number
  practicedWords: number
  todayWords: number
  masteredWords: number
}

export interface VocabularyMapData {
  book?: {
    code: string
    name: string
    wordCount: number
    singleWordCount?: number
    phraseCount?: number
  }
  summary: MapSummary
  scoreSummary?: MapScoreSummary
  themes?: Array<{ id: string; label: string }>
  /** 本书当前筛选命中的词数；足迹不返回。 */
  matchCount?: number
  words: MapWordEntry[]
  weakestTopics?: string[]
}

export const STATUS_LABELS: Record<string, string> = {
  mastered: '已掌握',
  learning: '熟悉',
  unfamiliar: '陌生',
  unpracticed: '未练习'
}

export const TOPIC_LABELS: Record<string, string> = {
  daily: '日常生活',
  education: '教育学习',
  work: '工作职场',
  nature: '自然动物',
  science: '科学',
  technology: '科技',
  travel: '旅行交通',
  health: '健康医疗',
  emotion: '情感心理',
  thinking: '思维认知',
  society: '社会',
  economy: '经济商业',
  arts: '艺术娱乐',
  media: '媒体传播',
  city: '城市生活',
  environment: '环境',
  history: '历史',
  sport: '体育运动',
  uncategorized: '未分类',
  school: '学校学习',
  entertainment: '艺术娱乐',
  abstract: '思维认知',
  business: '经济商业'
}
