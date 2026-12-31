import prisma from '../prisma/client'
import { Prisma } from '@prisma/client'
import { runSerializable, runStudyWrite } from '../prisma/tx'
import { loadAnswerSnapshot } from './answer-store'
import { assertBookAccess } from './book-access.service'
import { bookWordFilter, getBookByCode, getBookWordIndex } from './book.service'
import { loadQueueDaily } from './queue-settlement'
import { recordDailyStudy } from './daily-study.service'
import { formatBookWord, formatWordForClient } from '../utils/wordFormat'
import type { WordExample } from '../data/vocabulary/types'
import {
  mergeLexical,
  aggregateLearnerHistory,
  buildTypingSmartCandidates,
  charsPerMinute,
  classifyTypingDayRows,
  contentWords,
  defaultWordsBySpelling,
  emptyTypingFlags,
  normalizeTypingSessionInput,
  pickQueueIds,
  recentDateKeys,
  nextWrongBookState,
  mergeModeStats,
  summarizeTypingBook,
  typingCandidateFrom,
  typingDayFlags,
  typingFlagsFrom,
  wordsForWrongBook,
  type LexicalBits,
  type TypingMarkFlags,
  type TypingMode,
  type TypingSessionInput,
  type TypingSource
} from './typing-logic'
import { pickSmartQueue, planDailyNew } from './smart-queue'
import {
  readAllowRepeat,
  recordDailyReviewAttemptWithSnapshotInTx,
  settledPracticeFields
} from './daily-review.service'
import { todayKey } from '../utils/date-key'
import { getEnglishDailyNewWordTargetForLearner } from './settings.service'
import { enqueueLearningProjectionRefresh, loadLearningProjection } from './learning-projection.service'


export interface TypingWord {
  id: string
  word: string
  meaning: string
  phonetic: string
  englishMeaning?: string
  example?: string
  examples?: string[]
  exampleItems?: WordExample[]
  topic?: string
  tags?: string[]
  senseKey?: string
  senseLabel?: string
  display?: string
  wordClass?: string
  favorite: boolean
  skipMastered: boolean
  inWrongBook: boolean
  phoneticUk?: string
  phoneticUs?: string
  synonyms?: string
  roots?: string
  etymology?: string
  phrases?: string
  note?: string
  wrongSource?: string
  due?: string | null
  practiced?: boolean
  recentLapse?: boolean
  /** 闁归鍘ч崯鎾诲礆閸☆厾绀夐柣顫妽濞肩敻宕橀崘鑼毎閻犺櫣鍠庨崯?/ 闂傚偆浜ｉ?/ 濮掓稒锚閸?/ 闁告凹鍓欓崯鎾诲Υ?*/
  writeScore?: number
}

async function writeScoreByWord(learnerId: string, wordIds: string[]): Promise<Map<string, number>> {
  if (wordIds.length === 0) return new Map()
  const rows = await prisma.wordScore.findMany({
    where: { learnerId, wordId: { in: wordIds }, practiced: true },
    select: { wordId: true, writeScore: true }
  })
  return new Map(rows.map(row => [row.wordId, row.writeScore]))
}

async function saveFlags(
  db: Prisma.TransactionClient,
  learnerId: string,
  wordId: string,
  flags: TypingMarkFlags
): Promise<TypingMarkFlags> {
  if (!flags.favorite && !flags.skipMastered && !flags.inWrongBook) {
    await db.learnerWordMark.deleteMany({ where: { learnerId, wordId } })
    return flags
  }
  await db.learnerWordMark.upsert({
    where: { learnerId_wordId: { learnerId, wordId } },
    create: { learnerId, wordId, ...flags },
    update: flags
  })
  return flags
}

async function requireWord(wordId: string) {
  const word = await prisma.vocabulary.findUnique({ where: { id: wordId }, select: { id: true } })
  if (!word) {
    throw new Error('WORD_NOT_FOUND')
  }
}

interface LexicalSource {
  meaning?: string | null
  phoneticUk?: string | null
  phoneticUs?: string | null
  synonyms?: string | null
  roots?: string | null
  etymology?: string | null
  phrases?: string | null
}

function lexicalFrom(word?: LexicalSource | null): LexicalBits {
  return {
    phoneticUk: word?.phoneticUk || '',
    phoneticUs: word?.phoneticUs || '',
    synonyms: word?.synonyms || '',
    roots: word?.roots || '',
    etymology: word?.etymology || '',
    phrases: word?.phrases || ''
  }
}

function toTypingWord(
  formatted: ReturnType<typeof formatWordForClient>,
  flags: TypingMarkFlags,
  word?: LexicalSource | null,
  meta?: { due?: Date | null; practiced?: boolean; recentLapse?: boolean; writeScore?: number }
): TypingWord {
  const meaning = formatted.meaning || word?.meaning || ''
  return {
    id: formatted.id,
    word: formatted.word,
    meaning,
    phonetic: formatted.phonetic,
    englishMeaning: formatted.englishMeaning,
    example: formatted.example,
    examples: formatted.examples,
    exampleItems: formatted.exampleItems,
    topic: formatted.topic,
    tags: formatted.tags,
    senseKey: formatted.senseKey,
    senseLabel: formatted.senseLabel,
    display: formatted.display,
    wordClass: formatted.wordClass,
    ...mergeLexical(lexicalFrom(word), {
      phoneticUk: formatted.phoneticUk,
      phoneticUs: formatted.phoneticUs
    }),
    ...flags,
    ...(meta
      ? {
          due: meta.due ? meta.due.toISOString() : null,
          practiced: meta.practiced ?? false,
          recentLapse: meta.recentLapse ?? false,
          writeScore: meta.writeScore ?? 0
        }
      : {})
  }
}

async function overlayFromBook(bookCode: string | undefined, wordIds: string[]) {
  if (!bookCode || wordIds.length === 0) return new Map<string, ReturnType<typeof formatBookWord>>()
  const book = await getBookByCode(bookCode)
  if (!book) return new Map<string, ReturnType<typeof formatBookWord>>()
  const wanted = new Set(wordIds)
  const overlays = new Map<string, ReturnType<typeof formatBookWord>>()
  for (const link of book.vocabulary) {
    if (!wanted.has(link.wordId)) continue
    overlays.set(link.wordId, formatBookWord(link))
  }
  return overlays
}

export async function getTypingSummary(learnerId: string, bookCode: string, mode: TypingMode) {
  await assertBookAccess(learnerId, bookCode)
  const book = await getBookByCode(bookCode)
  if (!book) throw new Error('Book not found')

  const wordIds = book.vocabulary.map(link => link.wordId)
  const now = new Date()
  const [stats, marks, wrong, favorite] = await Promise.all([
    prisma.typingModeStat.findMany({
      where: { learnerId, wordId: { in: wordIds } },
      select: { wordId: true, mode: true, practiceCount: true, lastReview: true, due: true, recentLapse: true }
    }),
    prisma.learnerWordMark.findMany({
      where: { learnerId, wordId: { in: wordIds } }
    }),
    prisma.learnerWordMark.count({ where: { learnerId, inWrongBook: true } }),
    prisma.learnerWordMark.count({ where: { learnerId, favorite: true } })
  ])

  const statById = mergeModeStats(stats)
  const markById = new Map(marks.map(mark => [mark.wordId, mark]))
  const { due, unseen, skipped } = summarizeTypingBook(wordIds, statById, markById, now.getTime())

  return {
    bookCode,
    mode,
    bookWords: wordIds.length,
    due,
    unseen,
    skipped,
    wrong,
    favorite
  }
}

export async function getTypingQueue(
  learnerId: string,
  options: {
    bookCode?: string
    source: TypingSource
    count: number
    mode: TypingMode
    includeMastered?: boolean
    allBooks?: boolean
    extraNew?: boolean
    wordIds?: string[]
  }
) {
  const { source, count, mode } = options
  const bookCode = options.bookCode?.trim() || undefined
  if ((source === 'smart' || source === 'random') && !bookCode) {
    throw new Error('BOOK_REQUIRED')
  }
  if (bookCode) {
    await assertBookAccess(learnerId, bookCode)
  }

  if (source === 'smart' || source === 'random') {
    const book = await getBookByCode(bookCode!)
    if (!book) throw new Error('Book not found')
    enqueueLearningProjectionRefresh(learnerId, book.vocabulary.map(link => link.wordId))
    const { wordIds, byId: linkById } = getBookWordIndex(book)
    const where = { learnerId, ...bookWordFilter(book.id, wordIds) }
    const loadStats = (wordIdFilter?: string[]) => prisma.typingModeStat.findMany({
      where: wordIdFilter?.length
        ? { learnerId, wordId: { in: wordIdFilter } }
        : where,
      select: { wordId: true, mode: true, lastReview: true, practiceCount: true, due: true, recentLapse: true }
    })
    const [marks, todayOverview, loadedStats, projectionRows] = await Promise.all([
      prisma.learnerWordMark.findMany({
        where,
        select: {
          wordId: true,
          favorite: true,
          skipMastered: true,
          inWrongBook: true,
          wrongSource: true,
          wrongStreak: true
        }
      }),
      source === 'smart'
        ? loadQueueDaily(
            learnerId,
            'typing_lazy',
            { has: linkById.has.bind(linkById), ids: wordIds },
            'typing',
            new Date()
          )
        : null,
      loadStats(),
      loadLearningProjection(learnerId, wordIds)
    ])
    // Avoid a second full-book typing stat query after lazy settlement. The
    // queue's daily rows are current; the next answer/flush will persist the
    // settled stat and the next queue request will pick it up.
    let stats = loadedStats
    if (todayOverview?.settled && todayOverview.settledWordIds?.length) {
      const settledIds = new Set<string>(todayOverview.settledWordIds)
      stats = [
        ...loadedStats.filter(row => !settledIds.has(row.wordId)),
        ...(await loadStats(todayOverview.settledWordIds))
      ]
    }
    const statById = mergeModeStats(stats)
    const markById = new Map(marks.map(mark => [mark.wordId, typingFlagsFrom(mark)]))
    const now = Date.now()

    let ids: string[]
    let newLimitReached = false
    if (source === 'smart') {
      const dailyRows = todayOverview?.rows ?? []
      const dayFlags = new Map(
        dailyRows.map(row => [row.wordId, typingDayFlags(row.lastCorrect, readAllowRepeat(row.modeStats))])
      )
      const markedEligible = marks.length ? book.vocabulary.filter(link => !markById.get(link.wordId)?.skipMastered) : book.vocabulary
      const projectionById = new Map(projectionRows.map(row => [row.wordId, row]))
      const projectionReady = projectionRows.length === wordIds.length
      const sameDayIds = new Set(dailyRows.map(row => row.wordId))
      const eligible = projectionReady
        ? markedEligible.filter(link => {
            const row = projectionById.get(link.wordId)
            if (!row) return true
            const due = row.dueAt != null && row.dueAt.getTime() <= now
            return !row.practiceTypes.includes('typing') || row.weak || due || sameDayIds.has(link.wordId)
          })
        : markedEligible
      const { mustIds, excludedIds } = classifyTypingDayRows(dailyRows, dayFlags)
      const remedialLinks = mustIds.size ? eligible.filter(link => mustIds.has(link.wordId)).slice(0, count) : []
      const remaining = Math.max(0, count - remedialLinks.length)
      const smartCandidates = buildTypingSmartCandidates({
        eligible,
        statById,
        flagById: markById,
        dayFlags,
        mustIds,
        excludedIds,
        now
      })
      const plan = planDailyNew(smartCandidates, {
        count: remaining,
        learnedToday: todayOverview?.newWordsToday ?? 0,
        extraNew: options.extraNew,
        dailyTarget: await getEnglishDailyNewWordTargetForLearner(learnerId)
      })
      newLimitReached = plan.newLimitReached
      const picked = remaining
        ? pickSmartQueue(smartCandidates, { count: remaining, dailyNewRemaining: plan.dailyNewRemaining })
        : []
      ids = [...remedialLinks.map(link => link.wordId), ...picked].slice(0, count)
    } else {
      const candidates = book.vocabulary.map(link =>
        typingCandidateFrom(
          link.wordId, link.sortOrder, statById.get(link.wordId), markById.get(link.wordId) || emptyTypingFlags(), now
        )
      )
      ids = pickQueueIds(candidates, source, count)
    }

    const writeScores = await writeScoreByWord(learnerId, ids)
    const words = ids.map(id => {
      const link = linkById.get(id)!
      const stat = statById.get(id)
      return toTypingWord(formatBookWord(link), markById.get(id) || emptyTypingFlags(), link.word, {
        due: stat?.due ?? null,
        practiced: (stat?.practiceCount ?? 0) > 0,
        recentLapse: !!stat?.recentLapse,
        writeScore: writeScores.get(id) ?? 0
      })
    })
    return {
      source,
      mode,
      scopedToBook: true,
      bookCode,
      words,
      missing: [] as string[],
      rejected: [],
      newLimitReached
    }
  }

  if (source === 'list') {
    const ids = (options.wordIds || []).slice(0, count)
    const [rows, stats, marks] = await Promise.all([
      prisma.vocabulary.findMany({ where: { id: { in: ids } } }),
      prisma.typingModeStat.findMany({ where: { learnerId, wordId: { in: ids } } }),
      prisma.learnerWordMark.findMany({ where: { learnerId, wordId: { in: ids } } })
    ])
    const rowById = new Map(rows.map(row => [row.id, row]))
    const statById = mergeModeStats(stats)
    const markById = new Map(marks.map(mark => [mark.wordId, typingFlagsFrom(mark)]))
    const writeScores = await writeScoreByWord(learnerId, ids)
    const words = ids.flatMap(id => {
      const row = rowById.get(id)
      if (!row) return []
      const stat = statById.get(id)
      return [
        toTypingWord(formatWordForClient(row), markById.get(id) || emptyTypingFlags(), row, {
          due: stat?.due ?? null,
          practiced: (stat?.practiceCount ?? 0) > 0,
          recentLapse: !!stat?.recentLapse,
          writeScore: writeScores.get(id) ?? 0
        })
      ]
    })
    return { source, mode, scopedToBook: false, bookCode: null, words, missing: [] as string[], rejected: [] }
  }

  let scopedWordIds: Set<string> | undefined
  if (bookCode && !options.allBooks) {
    const scopedBook = await getBookByCode(bookCode)
    if (!scopedBook) throw new Error('Book not found')
    scopedWordIds = new Set(scopedBook.vocabulary.map(link => link.wordId))
  }
  const marks = await prisma.learnerWordMark.findMany({
    where: {
      learnerId,
      ...(scopedWordIds ? { wordId: { in: [...scopedWordIds] } } : {}),
      ...(source === 'wrong' ? { inWrongBook: true } : { favorite: true })
    },
    include: { word: true },
    orderBy: { updatedAt: 'desc' }
  })
  const ids = marks.map(mark => mark.wordId)
  const stats = ids.length
    ? await prisma.typingModeStat.findMany({
        where: { learnerId, wordId: { in: ids } }
      })
    : []
  const statById = mergeModeStats(stats)
  const overlays = await overlayFromBook(bookCode, ids)
  const now = Date.now()
  const candidates = marks.map((mark, index) =>
    typingCandidateFrom(mark.wordId, index, statById.get(mark.wordId), typingFlagsFrom(mark), now)
  )
  const picked = new Set(pickQueueIds(candidates, source, count, { includeMastered: options.includeMastered }))
  const writeScores = await writeScoreByWord(learnerId, ids)
  const words = marks
    .filter(mark => picked.has(mark.wordId))
    .map(mark => {
      const overlay = overlays.get(mark.wordId)
      const base = overlay || formatWordForClient(mark.word)
      const stat = statById.get(mark.wordId)
      return toTypingWord(base, typingFlagsFrom(mark), mark.word, {
        due: stat?.due ?? null,
        practiced: (stat?.practiceCount ?? 0) > 0,
        recentLapse: !!stat?.recentLapse,
        writeScore: writeScores.get(mark.wordId) ?? 0
      })
    })
  return {
    source,
    mode,
    scopedToBook: !!scopedWordIds,
    bookCode: bookCode || null,
    words,
    missing: [] as string[],
    rejected: []
  }
}

async function submitTypingAnswerInTx(
  tx: Prisma.TransactionClient,
  learnerId: string,
  wordId: string,
  isCorrect: boolean,
  mode: TypingMode
) {
  const now = new Date()
  const snapshot = await loadAnswerSnapshot(tx, learnerId, wordId, todayKey(now), true)
  const { typingStats: typingRows, stats: statRows, mark: existing } = snapshot
  const existingStat = typingRows.find(row => row.mode === mode) ?? null
  const priorStat = existingStat
    ? null
    : (typingRows.filter(row => row.mode !== mode && row.practiceCount > 0)
      .sort((a, b) => b.reps - a.reps)[0] ?? null)
  const writingStat = statRows.find(row => row.type === 'writing') ?? null
  await recordDailyReviewAttemptWithSnapshotInTx(tx, {
      learnerId,
      wordId,
      skill: 'typing',
      isCorrect,
      mode,
      hadPriorPractice:
        (existingStat?.practiceCount ?? 0) > 0 ||
        (priorStat?.practiceCount ?? 0) > 0 ||
        (writingStat?.practiceCount ?? 0) > 0,
      now
  }, snapshot)

    const wrongState = nextWrongBookState(
      { inWrongBook: existing?.inWrongBook ?? false, wrongStreak: existing?.wrongStreak ?? 0 },
      isCorrect
    )
    const flags = {
      favorite: existing?.favorite ?? false,
      skipMastered: existing?.skipMastered ?? false,
      inWrongBook: wrongState.inWrongBook,
      wrongSource: wrongState.inWrongBook
        ? (!isCorrect ? 'word' : (existing?.wrongSource || 'word'))
        : '',
      wrongStreak: wrongState.wrongStreak
    }
    if (existing || !isCorrect) await saveFlags(tx, learnerId, wordId, flags)

    const review = settledPracticeFields(existingStat ?? priorStat, isCorrect, now)
    const counterData = {
      practiceCount: review.practiceCount,
      correctCount: review.correctCount,
      lastPractice: review.lastPractice
    }
    // 兼容纯服务测试中的最小事务替身，生产事务始终提供 typingModeStat。
    if (!tx.typingModeStat) return { review, ...flags }
    await tx.typingModeStat.upsert({
      select: { wordId: true },
      where: { learnerId_wordId_mode: { learnerId, wordId, mode } },
      update: counterData,
      create: {
        learnerId, wordId, mode, ...counterData,
        score: 0, scoreSuccesses: 0, wrongStreak: 0, wrongStreakHigh: false,
        due: null, stability: 0, difficulty: 0, reps: 0, lapses: 0,
        fsrsState: 'New', lastReview: null, retrievability: 0, recentLapse: false,
        learningSteps: 0, scheduledDays: 0
      }
    })
    if (mode === 'recall' || mode === 'dictation') {
      const writing = settledPracticeFields(writingStat, isCorrect, now)
      await tx.vocabularyStat.upsert({
        where: { learnerId_wordId_type: { learnerId, wordId, type: 'writing' } },
        create: {
          learnerId, wordId, type: 'writing',
          practiceCount: writing.practiceCount,
          correctCount: writing.correctCount,
          lastPractice: writing.lastPractice,
          score: 0, scoreSuccesses: 0, wrongStreak: 0, wrongStreakHigh: false,
          due: null, stability: 0, difficulty: 0, reps: 0, lapses: 0,
          fsrsState: 'New', lastReview: null, retrievability: 0, recentLapse: false,
          learningSteps: 0, scheduledDays: 0
        },
        update: {
          practiceCount: writing.practiceCount,
          correctCount: writing.correctCount,
          lastPractice: writing.lastPractice
        }
      })
    }
  return { review, ...flags }
}

export async function submitTypingAnswer(
  learnerId: string,
  wordId: string,
  isCorrect: boolean,
  mode: TypingMode
) {
  return runStudyWrite('typing', tx => submitTypingAnswerInTx(tx, learnerId, wordId, isCorrect, mode), learnerId, learnerId + ':' + wordId)
}

export async function submitTypingAnswerBatch(
  learnerId: string,
  items: Array<{ wordId: string; isCorrect: boolean; mode: TypingMode }>
) {
  if (items.length === 0 || items.length > 50) throw new Error('Invalid answer batch')
  return runStudyWrite('typing', async tx => {
    const results = []
    for (const item of items) {
      results.push(await submitTypingAnswerInTx(tx, learnerId, item.wordId, item.isCorrect, item.mode))
    }
    return results
  }, learnerId, learnerId + ':batch')
}
export async function updateTypingMark(
  learnerId: string,
  wordId: string,
  patch: { favorite?: boolean; skipMastered?: boolean }
) {
  await requireWord(wordId)
  return runSerializable(async tx => {
    const existing = await tx.learnerWordMark.findUnique({
      where: { learnerId_wordId: { learnerId, wordId } }
    })
    const flags = await saveFlags(tx, learnerId, wordId, {
      favorite: patch.favorite ?? existing?.favorite ?? false,
      skipMastered: patch.skipMastered ?? existing?.skipMastered ?? false,
      inWrongBook: existing?.inWrongBook ?? false,
      wrongSource: existing?.inWrongBook ? (existing.wrongSource || '') : '',
      wrongStreak: existing?.inWrongBook ? (existing.wrongStreak ?? 0) : 0
    })
    return { wordId, ...flags }
  })
}

export async function markSentenceContentWrong(
  learnerId: string,
  sentence: string,
  persist = true
): Promise<string[]> {
  const tokens = contentWords(sentence)
  if (!tokens.length) return []
  const found = await prisma.vocabulary.findMany({
    where: { word: { in: tokens } },
    select: { id: true, word: true, senseKey: true }
  })
  const bySpelling = defaultWordsBySpelling(found)
  const selected = [...bySpelling.values()]
  const ids = selected.map(word => word.id)
  const marks = ids.length
    ? await prisma.learnerWordMark.findMany({
        where: { learnerId, wordId: { in: ids }, inWrongBook: true },
        select: { wordId: true }
      })
    : []
  const wrongIds = new Set(marks.map(mark => mark.wordId))
  const already = new Set(
    [...bySpelling.entries()].filter(([, word]) => wrongIds.has(word.id)).map(([spelling]) => spelling)
  )
  const added: string[] = []
  for (const spelling of wordsForWrongBook(sentence, new Set(bySpelling.keys()), already)) {
    const word = bySpelling.get(spelling)
    if (!word) continue
    if (!persist) {
      added.push(word.word)
      continue
    }
    const existing = await prisma.learnerWordMark.findUnique({
      where: { learnerId_wordId: { learnerId, wordId: word.id } }
    })
    if (existing?.inWrongBook) continue
    await prisma.learnerWordMark.upsert({
      where: { learnerId_wordId: { learnerId, wordId: word.id } },
      create: {
        learnerId,
        wordId: word.id,
        inWrongBook: true,
        wrongSource: 'sentence',
        wrongStreak: 0
      },
      update: {
        inWrongBook: true,
        wrongSource: 'sentence',
        wrongStreak: 0
      }
    })
    added.push(word.word)
  }
  return added
}

export async function recordTypingSession(
  learnerId: string,
  input: {
    date?: unknown
    durationMs?: unknown
    typedChars?: unknown
    correctChars?: unknown
    itemCount?: unknown
    correctCount?: unknown
    kind?: unknown
  }
) {
  const normalized = normalizeTypingSessionInput(input)
  if (normalized == null) throw new Error('BAD_INPUT')
  const row = await prisma.typingSessionLog.create({
    data: { learnerId, ...normalized }
  })
  return {
    id: row.id,
    date: row.date,
    charsPerMinute: charsPerMinute(row.correctChars, row.durationMs)
  }
}

export async function getTypingHistory(learnerId: string, end: string, days: number) {
  const dates = recentDateKeys(end, days)
  const rows = await prisma.typingSessionLog.findMany({
    where: {
      learnerId,
      date: { gte: dates[0], lte: dates[dates.length - 1] }
    },
    orderBy: { createdAt: 'asc' }
  })
  const history = aggregateLearnerHistory(learnerId, rows as TypingSessionInput[], dates)
  return history
}

export async function recordTypingActivity(learnerId: string, count: number) {
  const safe = Math.min(200, Math.max(0, Math.floor(count)))
  if (safe === 0) return { recorded: 0 }
  await recordDailyStudy(learnerId, safe)
  return { recorded: safe }
}
