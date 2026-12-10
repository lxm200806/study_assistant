export type SessionMode = 'coverage' | 'smart' | 'weak' | 'review' | 'unit' | 'screen'

export type MasteryStatus = 'mastered' | 'learning' | 'unfamiliar' | 'unpracticed'
export type WeakReason = 'overdue' | 'low_retention' | 'recent_lapse'

export interface BookProgress {
  bookCode: string
  wordCount: number
  practicedCount: number
  coverageRate: number
  cycleRemaining: number
  cyclePracticedCount: number
}

export interface SessionUnitMeta {
  id: string
  total: number
  remainingAfter: number
  complete: boolean
  nextUnitId: string | null
}

export interface SessionResponse {
  words: import('@/types').Vocabulary[]
  progress: BookProgress
  mode: SessionMode
  unit?: SessionUnitMeta
  /** 服务端签发的本次词表凭证，完成会话时回传。 */
  sessionToken?: string
}

export interface CategoryStats {
  type: string
  label: string
  mastered: number
  learning: number
  weak: number
  unpracticed: number
  avgMastery: number
  wordCount: number
}

export interface TopicStats {
  topic: string
  label: string
  avgMastery: number
  weakCount: number
  wordCount: number
  mastered: number
}

export interface WordTypeStats {
  practiceCount: number
  correctCount: number
  mastery: number
  accuracy: number
  due?: string | null
  retrievability?: number
  reps?: number
  lapses?: number
  fsrsState?: string
  weakReason?: WeakReason
}

export interface MapWordEntry {
  wordId: string
  word: string
  meaning: string
  phonetic?: string | null
  phoneticUk?: string | null
  phoneticUs?: string | null
  contentType: string | null
  topic: string | null
  tags: string[]
  mastery: number
  status: MasteryStatus
  recognize?: number | null
  write?: number | null
  skillLabel?: string
  lastPractice: string | null
  byType: Record<string, number>
  typeStats?: WordTypeStats
  /** 用户可理解的综合掌握分（0–99）。 */
  score?: number
  scoreLabel?: string
  /** 今天练过才有值。 */
  todayScore?: number | null
  recognizeScore?: number
  writeScore?: number
  typingScore?: number
  scorePracticed?: boolean
}

export interface MapScoreSummary {
  totalScore: number
  todayScore: number
  practicedWords: number
  todayWords: number
  masteredWords: number
}

export interface VocabularyMapData {
  book?: { code: string; name: string; wordCount: number }
  summary: {
    mastered: number
    learning: number
    unfamiliar: number
    unpracticed: number
    practiced?: number
    coverageRate: number
    totalUniqueWords?: number
    masteredWords?: number
  }
  scoreSummary?: MapScoreSummary
  byContentType: CategoryStats[]
  byTopic: TopicStats[]
  words: MapWordEntry[]
  weakestTopics: string[]
}

export const SESSION_MODE_LABELS: Record<SessionMode, string> = {
  coverage: '全书覆盖',
  smart: '智能推荐',
  weak: '薄弱优先',
  review: '到期优先',
  unit: '单元顺序',
  screen: '快速筛选'
}

export const STATUS_LABELS: Record<MasteryStatus, string> = {
  mastered: '已掌握',
  learning: '熟悉',
  unfamiliar: '陌生',
  unpracticed: '未练习'
}

export const STATUS_COLORS: Record<MasteryStatus, string> = {
  mastered: '#4caf50',
  learning: '#2196f3',
  unfamiliar: '#ff9800',
  unpracticed: '#e0e0e0'
}

export const CONTENT_TYPE_COLORS: Record<string, string> = {
  fiction: '#9c27b0',
  'non-fiction': '#2196f3',
  function: '#607d8b'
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
  government: '政治政府',
  economy: '经济商业',
  arts: '艺术娱乐',
  media: '媒体传播',
  city: '城市生活',
  environment: '环境',
  history: '历史',
  sport: '体育运动',
  uncategorized: '未分类',
  // legacy
  'daily-life': '日常生活',
  school: '学校学习',
  entertainment: '艺术娱乐',
  abstract: '思维认知',
  business: '经济商业'
}
