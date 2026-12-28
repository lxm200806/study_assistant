import { todayKey } from '../utils/date-key'
import { getContentTypeLabel, TOPIC_CATEGORIES } from '../data/taxonomy'
import type { ContentType, TopicCategory } from '../data/vocabulary/types'
import type { AggregatedWordMastery } from './mastery-aggregate.service'
import { scoreLabel } from './word-score'
import type { WordScoreSnapshot } from './word-score.service'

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
  contentType: ContentType | null
  topic: TopicCategory | null
  tags: string[]
  mastery: number
  status: string
  recognize: number | null
  write: number | null
  skillLabel: string
  lastPractice: string | null
  byType: Record<string, number>
  /** 用户可理解的掌握总分（0–100）。 */
  score: number
  scoreLabel: string
  /** 今天练过才有值；0 表示今天练了但表现很差。 */
  todayScore: number | null
  recognizeScore: number
  writeScore: number
  typingScore: number
  scorePracticed: boolean
  /** 距下次复习几天，0＝该复习了；足迹返回 */
  dueInDays?: number | null
  battery?: number | null
  /** 足迹粗主题；本书词表不填。 */
  theme?: string
  themeLabel?: string
  typeStats?: {
    practiceCount: number
    correctCount: number
    mastery: number
    accuracy: number
    due: string | null
    retrievability: number
    reps: number
    lapses: number
    fsrsState: string
    weakReason?: 'overdue' | 'low_retention' | 'recent_lapse'
  }
}

export interface CategoryStats {
  type: ContentType
  label: string
  mastered: number
  learning: number
  weak: number
  unpracticed: number
  avgMastery: number
  wordCount: number
}

export interface TopicStats {
  topic: TopicCategory
  label: string
  avgMastery: number
  weakCount: number
  wordCount: number
  mastered: number
}

export interface WordRow {
  id: string
  word: string
  displayWord?: string | null
  wordClass?: string | null
  meaning: string
  phonetic?: string | null
  phoneticUk?: string | null
  phoneticUs?: string | null
  contentType: string | null
  topic: string | null
  tags: string[]
}

export function emptyAggregated(wordId: string): AggregatedWordMastery {
  return {
    wordId,
    mastery: 0,
    practiced: false,
    practiceCount: 0,
    byType: {},
    recognize: null,
    write: null,
    skill: 'none',
    skillLabel: '未练习',
    lastPractice: null
  }
}

export function combinedStatus(aggregated: AggregatedWordMastery): string {
  if (aggregated.skill === 'none' || !aggregated.practiced) return 'unpracticed'
  if (aggregated.skill === 'mastered') return 'mastered'
  if (aggregated.skill === 'partial' && aggregated.mastery < 2) return 'unfamiliar'
  return 'learning'
}

export function toWordRow(word: {
  id: string
  word: string
  displayWord?: string | null
  wordClass?: string | null
  meaning: string
  phonetic?: string | null
  phoneticUk?: string | null
  phoneticUs?: string | null
  contentType?: string | null
  topic?: string | null
  tags?: string[] | null
}): WordRow {
  return {
    id: word.id,
    word: word.word,
    displayWord: word.displayWord || '',
    wordClass: word.wordClass || '',
    meaning: word.meaning,
    phonetic: word.phonetic || null,
    phoneticUk: word.phoneticUk || null,
    phoneticUs: word.phoneticUs || null,
    contentType: word.contentType || null,
    topic: word.topic || null,
    tags: word.tags || []
  }
}

export function toMapWord(
  word: WordRow,
  aggregated: AggregatedWordMastery,
  score?: WordScoreSnapshot,
  today: string = todayKey()
): MapWordEntry {
  // 今日分只在 today_date 等于今天时有效，避免跨天残留。
  const todayScore = score && score.todayDate === today ? score.todayScore : null
  return {
    wordId: word.id,
    word: word.word,
    display: word.displayWord || undefined,
    wordClass: word.wordClass || undefined,
    meaning: word.meaning,
    phonetic: word.phonetic || null,
    phoneticUk: word.phoneticUk || null,
    phoneticUs: word.phoneticUs || null,
    contentType: (word.contentType as ContentType) || null,
    topic: (word.topic as TopicCategory) || null,
    tags: word.tags || [],
    mastery: aggregated.mastery,
    status: combinedStatus(aggregated),
    lastPractice: aggregated.lastPractice?.toISOString() || null,
    byType: aggregated.byType as Record<string, number>,
    recognize: aggregated.recognize,
    write: aggregated.write,
    skillLabel: aggregated.skillLabel,
    score: score?.score ?? 0,
    scoreLabel: score?.practiced ? scoreLabel(score.score) : '未练习',
    todayScore,
    recognizeScore: score?.recognizeScore ?? 0,
    writeScore: score?.writeScore ?? 0,
    typingScore: score?.typingScore ?? 0,
    scorePracticed: score?.practiced ?? false
  }
}

export function buildSummary(words: Array<Pick<MapWordEntry, 'status'>>) {
  const mastered = words.filter(w => w.status === 'mastered').length
  const learning = words.filter(w => w.status === 'learning').length
  const unfamiliar = words.filter(w => w.status === 'unfamiliar').length
  const unpracticed = words.filter(w => w.status === 'unpracticed').length
  const practiced = words.length - unpracticed

  return {
    mastered,
    learning,
    unfamiliar,
    unpracticed,
    practiced,
    coverageRate: words.length > 0 ? Math.round((practiced / words.length) * 100) : 0
  }
}

/** 总和展示：总计分 = 已学单词平均综合分；今日分 = 今天练过的单词平均分。 */
export function buildScoreSummary(
  words: Array<Pick<MapWordEntry, 'scorePracticed' | 'todayScore' | 'score'>>
) {
  const practiced = words.filter(w => w.scorePracticed)
  const todayWords = words.filter(w => w.todayScore != null)
  const totalScore = practiced.length
    ? Math.round(practiced.reduce((sum, w) => sum + w.score, 0) / practiced.length)
    : 0
  const todayScore = todayWords.length
    ? Math.round(todayWords.reduce((sum, w) => sum + (w.todayScore ?? 0), 0) / todayWords.length)
    : 0
  return {
    totalScore,
    todayScore,
    practicedWords: practiced.length,
    todayWords: todayWords.length,
    masteredWords: practiced.filter(w => w.score >= 80).length
  }
}

export function buildContentTypeStats(
  words: Array<Pick<MapWordEntry, 'contentType' | 'status' | 'mastery'>>
): CategoryStats[] {
  const types: ContentType[] = ['fiction', 'non-fiction', 'function']

  return types
    .map(type => {
      const subset = words.filter(w => w.contentType === type)
      const mastered = subset.filter(w => w.status === 'mastered').length
      const learning = subset.filter(w => w.status === 'learning').length
      const weak = subset.filter(w => w.status === 'unfamiliar').length
      const unpracticed = subset.filter(w => w.status === 'unpracticed').length
      const avgMastery = subset.length > 0
        ? Math.round(subset.reduce((s, w) => s + w.mastery, 0) / subset.length)
        : 0

      return {
        type,
        label: getContentTypeLabel(type),
        mastered,
        learning,
        weak,
        unpracticed,
        avgMastery,
        wordCount: subset.length
      }
    })
    .filter(c => c.wordCount > 0)
}

export function buildTopicStats(
  words: Array<Pick<MapWordEntry, 'topic' | 'status' | 'mastery'>>
): TopicStats[] {
  return TOPIC_CATEGORIES.map(meta => {
    const subset = words.filter(w => w.topic === meta.id)
    const weakCount = subset.filter(w => w.status === 'unfamiliar' || w.status === 'unpracticed').length
    const mastered = subset.filter(w => w.status === 'mastered').length
    const avgMastery = subset.length > 0
      ? Math.round(subset.reduce((s, w) => s + w.mastery, 0) / subset.length)
      : 0

    return {
      topic: meta.id,
      label: meta.label,
      avgMastery,
      weakCount,
      wordCount: subset.length,
      mastered
    }
  })
    .filter(t => t.wordCount > 0)
    .sort((a, b) => a.avgMastery - b.avgMastery)
}

/** 最薄弱的主题：至少 2 个词的分类里取平均掌握度最低的前 N 个。 */
export function pickWeakestTopics(
  byTopic: TopicStats[],
  minWords = 2,
  limit = 3
): TopicCategory[] {
  return [...byTopic]
    .sort((a, b) => a.avgMastery - b.avgMastery)
    .filter(t => t.wordCount >= minWords)
    .slice(0, limit)
    .map(t => t.topic)
}
