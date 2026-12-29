import prisma from '../prisma/client'
import { WORD_TYPES } from '../types'
import { getBookByCode } from './book.service'
import {
  aggregateBookWordStats,
  getMasteryStatus,
  buildTypeStatsFromEntry,
  type WordStatEntry
} from './mastery-aggregate.service'
import { loadDueInDays, loadWordScoreMap } from './word-score.service'
import { buildFsrsFieldsFromStat } from './review-engine.service'
import { countWordKinds } from '../utils/word-kind'
import { coarseTheme, normalizeTopic, presentCoarseThemes } from '../data/taxonomy'
import { asFlatSense, loadSenseHeads } from '../data/vocabulary/senses'
import type { ContentType } from '../data/vocabulary/types'
import { resolveWordDisplay } from '../data/vocabulary/display'
import {
  buildContentTypeStats,
  buildScoreSummary,
  buildSummary,
  buildTopicStats,
  emptyAggregated,
  pickWeakestTopics,
  toMapWord,
  toWordRow,
  type MapWordEntry,
  type WordRow
} from './graph-logic'

export type { CategoryStats, MapWordEntry, TopicStats } from './graph-logic'

/* ─── Helpers ─── */

async function loadStatsMap(userId: string, wordIds: string[]): Promise<Map<string, WordStatEntry[]>> {
  const map = new Map<string, WordStatEntry[]>()
  if (!wordIds.length) return map
  const stats = await prisma.vocabularyStat.findMany({
    where: { learnerId: userId, wordId: { in: wordIds }, type: { in: WORD_TYPES } }
  })
  for (const stat of stats) {
    const list = map.get(stat.wordId) || []
    list.push(statToWordEntry(stat))
    map.set(stat.wordId, list)
  }
  return map
}

function statToWordEntry(stat: any): WordStatEntry {
  // 记忆保持率随时间下降，按现在算，不用上次复习时存下的值。
  const current = buildFsrsFieldsFromStat(stat)
  return {
    wordId: stat.wordId,
    type: stat.type as WordStatEntry['type'],
    practiceCount: stat.practiceCount,
    correctCount: stat.correctCount,
    mastery: current.mastery,
    lastPractice: stat.lastPractice,
    due: stat.due,
    stability: stat.stability,
    difficulty: stat.difficulty,
    reps: stat.reps,
    lapses: stat.lapses,
    fsrsState: stat.fsrsState,
    lastReview: stat.lastReview,
    retrievability: current.retrievability,
    recentLapse: stat.recentLapse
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

  const bookWords = [...book.vocabulary].sort((a, b) => a.sortOrder - b.sortOrder)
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
  const weakestTopics = pickWeakestTopics(byTopic)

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
  const weakestTopics = pickWeakestTopics(byTopic)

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

  const due = await loadDueInDays(learnerId, rows.map(row => row.wordId))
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
    entry.status = entry.score >= 80 ? 'mastered' : 'learning'
    entry.theme = theme.id
    entry.themeLabel = theme.label
    entry.dueInDays = due.get(row.wordId)?.all ?? null
    entry.battery = due.get(row.wordId)?.battery ?? null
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
  const filteredWeakestTopics = pickWeakestTopics(filteredByTopic)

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
