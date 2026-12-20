import prisma from '../prisma/client'
import { getBookByCode } from './book.service'
import {
  aggregateWordMastery,
  aggregateBookWordStats,
  getMasteryStatus,
  buildTypeStatsFromEntry,
  type WordStatEntry
} from './mastery-aggregate.service'
import { scoreLabel } from './word-score'
import { loadWordScoreMap, type WordScoreSnapshot } from './word-score.service'
import { computeDisplayMastery } from './review-engine.service'
import { todayKey } from '../utils/date-key'
import { countWordKinds } from '../utils/word-kind'
import { coarseTheme, getContentTypeLabel, normalizeTopic, presentCoarseThemes, TOPIC_CATEGORIES } from '../data/taxonomy'
import { asFlatSense, loadSenseHeads } from '../data/vocabulary/senses'
import type { ContentType, TopicCategory } from '../data/vocabulary/types'
import { resolveWordDisplay } from '../data/vocabulary/display'

/* ═══════════════════════════════════════════
 *  Type Definitions
 * ═══════════════════════════════════════════ */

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
  /** 用户可理解的综合掌握分（0–99）。 */
  score: number
  scoreLabel: string
  /** 今天练过才有值；0 表示今天练了但表现很差。 */
  todayScore: number | null
  recognizeScore: number
  writeScore: number
  typingScore: number
  scorePracticed: boolean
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

/* ─── Helpers ─── */

async function loadStatsMap(userId: string, wordIds: string[]): Promise<Map<string, WordStatEntry[]>> {
  const map = new Map<string, WordStatEntry[]>()
  if (!wordIds.length) return map
  const stats = await prisma.vocabularyStat.findMany({
    where: { learnerId: userId, wordId: { in: wordIds } }
  })
  for (const stat of stats) {
    const list = map.get(stat.wordId) || []
    list.push(statToWordEntry(stat))
    map.set(stat.wordId, list)
  }
  return map
}

function statToWordEntry(stat: any): WordStatEntry {
  return {
    wordId: stat.wordId,
    type: stat.type as WordStatEntry['type'],
    practiceCount: stat.practiceCount,
    correctCount: stat.correctCount,
    mastery: computeDisplayMastery(stat.reps ?? 0, stat.retrievability ?? 0),
    lastPractice: stat.lastPractice,
    due: stat.due,
    stability: stat.stability,
    difficulty: stat.difficulty,
    reps: stat.reps,
    lapses: stat.lapses,
    fsrsState: stat.fsrsState,
    lastReview: stat.lastReview,
    retrievability: stat.retrievability,
    recentLapse: stat.recentLapse
  }
}

function buildSummary(words: MapWordEntry[]) {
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
function buildScoreSummary(words: MapWordEntry[]) {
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
    masteredWords: practiced.filter(w => w.score >= 90).length
  }
}

function buildContentTypeStats(words: MapWordEntry[]): CategoryStats[] {
  const types: ContentType[] = ['fiction', 'non-fiction', 'function']

  return types.map(type => {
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
  }).filter(c => c.wordCount > 0)
}

function buildTopicStats(words: MapWordEntry[]): TopicStats[] {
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
  }).filter(t => t.wordCount > 0)
    .sort((a, b) => a.avgMastery - b.avgMastery)
}

interface WordRow {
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

function emptyAggregated(wordId: string): NonNullable<ReturnType<typeof aggregateWordMastery>> {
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

function combinedStatus(aggregated: NonNullable<ReturnType<typeof aggregateWordMastery>>): string {
  if (aggregated.skill === 'none' || !aggregated.practiced) return 'unpracticed'
  if (aggregated.skill === 'mastered') return 'mastered'
  if (aggregated.skill === 'partial' && aggregated.mastery < 2) return 'unfamiliar'
  return 'learning'
}

function toWordRow(word: {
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

function toMapWord(
  word: WordRow,
  aggregated: NonNullable<ReturnType<typeof aggregateWordMastery>>,
  score?: WordScoreSnapshot
): MapWordEntry {
  // 今日分只在 today_date 等于今天时有效，避免跨天残留。
  const todayScore = score && score.todayDate === todayKey() ? score.todayScore : null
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

/* ═══════════════════════════════════════════
 *  Public APIs
 * ═══════════════════════════════════════════ */

/** Book-level vocabulary map */
export async function getBookMap(userId: string, bookCode: string) {
  const book = await getBookByCode(bookCode)
  if (!book) {
    throw new Error('Book not found')
  }

  const bookWords = book.vocabulary.sort((a, b) => a.sortOrder - b.sortOrder)
  const wordIds = bookWords.map(bv => bv.wordId)
  const [statsMap, scoreMap] = await Promise.all([
    loadStatsMap(userId, wordIds),
    loadWordScoreMap(userId, wordIds)
  ])
  const aggregated = aggregateBookWordStats(wordIds, statsMap)

  const words: MapWordEntry[] = bookWords.map(bv =>
    toMapWord(
      toWordRow(bv.word),
      aggregated.get(bv.wordId) || emptyAggregated(bv.wordId),
      scoreMap.get(bv.wordId)
    )
  )

  const byTopic = buildTopicStats(words)
  const weakestTopics = byTopic
    .filter(t => t.wordCount >= 2)
    .slice(0, 3)
    .map(t => t.topic)

  return {
    book: {
      code: book.code,
      name: book.name,
      wordCount: book.wordCount,
      ...countWordKinds(bookWords.map(bv => bv.word.word))
    },
    summary: buildSummary(words),
    scoreSummary: buildScoreSummary(words),
    byContentType: buildContentTypeStats(words),
    byTopic,
    words,
    weakestTopics
  }
}

/**
 * Global vocabulary map = the global lexicon (senses), one entry per spelling.
 * Mastery comes from learner stats when present; lexicon-only words are unpracticed.
 */
export async function getGlobalMap(userId: string, limit = 20_000) {
  const heads = loadSenseHeads(limit)
  const senseByWord = new Map(heads.map(item => [item.word, item.sense]))
  const targetWords = heads.map(item => item.word)

  const dbRows = targetWords.length
    ? await prisma.vocabulary.findMany({
        where: { word: { in: targetWords } },
        select: { id: true, word: true, senseKey: true }
      })
    : []
  const idByWord = new Map<string, string>()
  for (const row of dbRows) {
    const key = row.word.toLowerCase()
    if (!idByWord.has(key) || row.senseKey === '') idByWord.set(key, row.id)
  }
  const dbIds = dbRows.map(row => row.id)
  const [statsMap, scoreMap] = await Promise.all([
    loadStatsMap(userId, dbIds),
    loadWordScoreMap(userId, dbIds)
  ])
  const aggregatedMap = aggregateBookWordStats(dbIds, statsMap)

  const words: MapWordEntry[] = targetWords.map(word => {
    const flat = asFlatSense(senseByWord.get(word))
    const id = idByWord.get(word) || `senses:${word}`
    const display = resolveWordDisplay(word)
    const row: WordRow = {
      id,
      word,
      displayWord: display.display || '',
      wordClass: display.wordClass || '',
      meaning: flat.meaning,
      phonetic: flat.phonetic || null,
      phoneticUk: flat.phoneticUk || null,
      phoneticUs: flat.phoneticUs || null,
      contentType: (flat.contentType as ContentType) || null,
      topic: normalizeTopic(flat.topic),
      tags: []
    }
    return toMapWord(
      row,
      aggregatedMap.get(id) || emptyAggregated(id),
      scoreMap.get(id)
    )
  })

  const byTopic = buildTopicStats(words)
  const weakestTopics = byTopic.filter(t => t.wordCount >= 2).slice(0, 3).map(t => t.topic)

  return {
    summary: {
      ...buildSummary(words),
      totalUniqueWords: words.length,
      masteredWords: words.filter(w => w.status === 'mastered').length
    },
    scoreSummary: buildScoreSummary(words),
    byContentType: buildContentTypeStats(words),
    byTopic,
    words,
    weakestTopics
  }
}

/** 当前学生学过的词，按粗主题归类。不扫全库。 */
export async function getMineMap(learnerId: string) {
  const rows = await prisma.wordScore.findMany({
    where: { learnerId, practiced: true },
    include: {
      word: {
        select: {
          id: true,
          word: true,
          displayWord: true,
          wordClass: true,
          meaning: true,
          phonetic: true,
          phoneticUk: true,
          phoneticUs: true,
          contentType: true,
          topic: true,
          tags: true
        }
      }
    }
  })

  const words: MapWordEntry[] = rows.map(row => {
    const theme = coarseTheme(row.word.topic)
    const entry = toMapWord(toWordRow(row.word), emptyAggregated(row.word.id), {
      wordId: row.wordId,
      score: row.score,
      recognizeScore: row.recognizeScore,
      writeScore: row.writeScore,
      typingScore: row.typingScore,
      todayScore: row.todayScore,
      todayDate: row.todayDate,
      practiced: true
    })
    entry.status = entry.score >= 90 ? 'mastered' : 'learning'
    entry.theme = theme.id
    entry.themeLabel = theme.label
    return entry
  })
  words.sort((a, b) => b.score - a.score || a.word.localeCompare(b.word))

  return {
    summary: buildSummary(words),
    scoreSummary: buildScoreSummary(words),
    themes: presentCoarseThemes(rows.map(row => row.word.topic)),
    words
  }
}

function buildTypeStats(
  statsMap: Map<string, WordStatEntry[]>,
  wordId: string,
  trainingType: string
) {
  const entry = statsMap.get(wordId)?.find(s => s.type === trainingType)
  const stats = buildTypeStatsFromEntry(entry)
  return { ...stats, due: stats.due?.toISOString() ?? null }
}

/** Book-word stats filtered by training type */
export async function getBookWordStats(userId: string, bookCode: string, trainingType?: string) {
  const book = await getBookByCode(bookCode)
  if (!book) throw new Error('Book not found')

  if (!trainingType) return getBookMap(userId, bookCode)

  const map = await getBookMap(userId, bookCode)
  const wordIds = book.vocabulary.map(bv => bv.wordId)
  const statsMap = await loadStatsMap(userId, wordIds)

  const words = map.words.map(w => {
    const entry = statsMap.get(w.wordId)?.find(s => s.type === trainingType)
    const typeStats = buildTypeStats(statsMap, w.wordId, trainingType)
    const practiced = typeStats.practiceCount > 0
    return {
      ...w,
      mastery: practiced ? typeStats.mastery : 0,
      status: getMasteryStatus(practiced ? typeStats.mastery : 0, practiced, entry),
      typeStats
    }
  })

  // Recalculate summary + breakdowns based on filtered words
  const filteredSummary = buildSummary(words)
  const filteredByContentType = buildContentTypeStats(words)
  const filteredByTopic = buildTopicStats(words)
  const filteredWeakestTopics = filteredByTopic
    .filter(t => t.wordCount >= 2)
    .slice(0, 3)
    .map(t => t.topic)

  return {
    book: map.book,
    summary: filteredSummary,
    scoreSummary: buildScoreSummary(words),
    byContentType: filteredByContentType,
    byTopic: filteredByTopic,
    words,
    weakestTopics: filteredWeakestTopics
  }
}
