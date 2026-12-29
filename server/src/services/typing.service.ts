import prisma from '../prisma/client'
import { Prisma } from '@prisma/client'
import { runSerializable, runStudyWrite } from '../prisma/tx'
import { assertBookAccess } from './book-access.service'
import { getBookByCode, getBookWordIndex } from './book.service'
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
import { cardInputFrom, scheduleCard } from './typing-schedule'
import { fsrsWriteFields } from './review-engine.service'
import { pickSmartQueue, planDailyNew } from './smart-queue'
import {
  hasPendingDailySettlement,
  loadTodayDailyOverview,
  readAllowRepeat,
  recordDailyReviewAttemptWithSnapshotInTx,
  settlePendingDailyReviews
} from './daily-review.service'
import { todayKey } from '../utils/date-key'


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
  /** 拼写分，用来决定跟写 / 闪记 / 默写 / 听写。 */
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
    const { wordIds, byId: linkById } = getBookWordIndex(book)
    const settleNow = new Date()
    const settleOptions = {
      skill: 'typing' as const,
      wordIds,
      includeToday: true,
      settleOnlyFinished: true,
      now: settleNow
    }
    // 第 1 轮并行：跳过标记 + 结算只读预检。
    const [marks, pendingSettle] = await Promise.all([
      prisma.learnerWordMark.findMany({
        where: { learnerId, wordId: { in: wordIds } }
      }),
      source === 'smart'
        ? hasPendingDailySettlement(learnerId, settleOptions)
        : Promise.resolve(false)
    ])
    if (pendingSettle) {
      // 先把这些词已完成的每日聚合落成 FSRS，再按最新状态选词。
      await settlePendingDailyReviews(learnerId, { ...settleOptions, maxTxAttempts: 2 })
    }
    // 第 2 轮并行：拼读统计 + 今日复习汇总。
    const [stats, todayOverview] = await Promise.all([
      prisma.typingModeStat.findMany({
        where: { learnerId, wordId: { in: wordIds } },
        select: { wordId: true, mode: true, lastReview: true, practiceCount: true, due: true, recentLapse: true }
      }),
      source === 'smart'
        ? loadTodayDailyOverview(learnerId, 'typing', linkById, settleNow)
        : Promise.resolve(null)
    ])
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
      const eligible = marks.length ? book.vocabulary.filter(link => !markById.get(link.wordId)?.skipMastered) : book.vocabulary
      const { mustIds, excludedIds } = classifyTypingDayRows(dailyRows, dayFlags)
      // 缓存词表已按 sortOrder 升序。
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
        extraNew: options.extraNew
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

export async function submitTypingAnswer(
  learnerId: string,
  wordId: string,
  isCorrect: boolean,
  mode: TypingMode
) {
  await requireWord(wordId)
  return runStudyWrite('typing', async tx => {
    const now = new Date()
    const today = todayKey(now)
    // 一次读出该词的拼读/技能/当天日聚合：既用于判断是否已练过，也供作答后刷新词分缓存。
    const [typingRows, statRows, todayRows] = await Promise.all([
      tx.typingModeStat.findMany({ where: { learnerId, wordId } }),
      tx.vocabularyStat.findMany({
        where: { learnerId, wordId },
        select: { type: true, score: true, practiceCount: true }
      }),
      tx.dailyWordReview.findMany({ where: { learnerId, wordId, date: today } })
    ])
    const existingStat = typingRows.find(row => row.mode === mode) ?? null
    const priorStat = existingStat
      ? null
      : (typingRows
          .filter(row => row.mode !== mode && row.practiceCount > 0)
          .sort((a, b) => b.reps - a.reps)[0] ?? null)
    const writingStat = statRows.find(row => row.type === 'writing') ?? null
    const daily = await recordDailyReviewAttemptWithSnapshotInTx(
      tx,
      {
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
      },
      {
        existing: todayRows.find(row => row.skill === 'typing') ?? null,
        stats: statRows,
        typingStats: typingRows,
        todayRows
      }
    )

    const existing = await tx.learnerWordMark.findUnique({
      where: { learnerId_wordId: { learnerId, wordId } }
    })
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
    // 查过且没有标记，答对不会产生标记；已有收藏仍按原规则更新排序时间。
    if (existing || !isCorrect) await saveFlags(tx, learnerId, wordId, flags)

    // Review 词当天不逐次推进 FSRS，等每日结算按当天表现落一次；
    // 当天已经结算过（例如快速筛选）也不再改 FSRS。
    if (daily.wasReview || daily.settledAt) {
      return { review: existingStat ?? {}, ...flags }
    }

    const review = scheduleCard(
      existingStat
        ? cardInputFrom(existingStat)
        : priorStat
          ? {
              practiceCount: 0,
              correctCount: 0,
              stability: priorStat.stability,
              difficulty: priorStat.difficulty,
              reps: Math.min(1, priorStat.reps),
              lapses: priorStat.lapses,
              fsrsState: 'Learning',
              lastReview: priorStat.lastReview,
              lastPractice: priorStat.lastPractice,
              retrievability: priorStat.retrievability,
              recentLapse: false,
              learningSteps: 0,
              scheduledDays: 0
            }
          : { practiceCount: 0, correctCount: 0 },
      isCorrect
    )
    const schedule = fsrsWriteFields(review)
    if (existingStat) {
      await tx.typingModeStat.update({
        select: { wordId: true },
        where: { learnerId_wordId_mode: { learnerId, wordId, mode } },
        data: schedule
      })
    } else {
      await tx.typingModeStat.create({
        select: { wordId: true },
        data: { learnerId, wordId, mode, ...schedule }
      })
    }
    // 跟写、自测只记在拼读方式里。默写和听写同时把同一份调度写入「会写」统计，
    // 只镜像拼读算出的下次复习时间，不再单独跑一次 FSRS，避免两套到期时间互相打架。
    if (mode === 'recall' || mode === 'dictation') {
      const { practiceCount: _practiceCount, correctCount: _correctCount, ...writingSchedule } = schedule
      await tx.vocabularyStat.upsert({
        where: { learnerId_wordId_type: { learnerId, wordId, type: 'writing' } },
        create: {
          learnerId,
          wordId,
          type: 'writing',
          practiceCount: 1,
          correctCount: isCorrect ? 1 : 0,
          ...writingSchedule
        },
        update: {
          practiceCount: { increment: 1 },
          ...(isCorrect ? { correctCount: { increment: 1 } } : {}),
          ...writingSchedule
        }
      })
    }
    return { review, ...flags }
  })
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
