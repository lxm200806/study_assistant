import prisma from '../prisma/client'
import { Prisma } from '@prisma/client'
import { PracticeDto, WordType } from '../types'

const TRAINING_TYPES: WordType[] = ['listening', 'speaking', 'reading', 'writing']
import {
  processPractice,
  fsrsWriteFields,
  buildFsrsFieldsFromStat,
  getMasteryStatus,
  getWeakReason,
  type FsrsStatFields
} from './review-engine.service'
import {
  deferredPracticeFields,
  recordDailyReviewAttemptWithSnapshotInTx,
  settledPracticeFields
} from './daily-review.service'
import { todayKey } from '../utils/date-key'
import { runStudyWrite } from '../prisma/tx'
import { loadAnswerSnapshot } from './answer-store'
export { isRetryableTxError as isRetryableTransactionError } from '../prisma/tx'

export interface PracticeResult extends FsrsStatFields {
  wordId: string
  type: WordType
  status: ReturnType<typeof getMasteryStatus>
  weakReason?: ReturnType<typeof getWeakReason>
}

function toPracticeResult(
  wordId: string,
  type: WordType,
  fields: FsrsStatFields
): PracticeResult {
  const status = getMasteryStatus(fields)
  const weakReason = getWeakReason(fields)
  return {
    wordId,
    type,
    ...fields,
    status,
    weakReason
  }
}

async function practiceInTx(
  tx: Prisma.TransactionClient,
  userId: string,
  dto: PracticeDto
): Promise<PracticeResult> {
  const { wordId, type, isCorrect, familiar } = dto
  const word = { learnerId: userId, wordId }
  const key = { ...word, type }
  const now = new Date()
  // 词级预读同时用于调度、当天去重和词分快照。
  const snapshot = await loadAnswerSnapshot(tx, userId, wordId, todayKey(now), false)
  const existing = snapshot.stats.find(row => row.type === type)
  const daily = await recordDailyReviewAttemptWithSnapshotInTx(
    tx,
    {
      ...word, skill: type, isCorrect, now,
      hadPriorPractice: (existing?.practiceCount ?? 0) > 0,
      allowRepeat: typeof familiar === 'boolean' ? !familiar && isCorrect : undefined
    },
    snapshot,
    true // 认读练习同时写入 TrainingRecord，筛选和拼读不写。
  )

  const where = { learnerId_wordId_type: key }
  const select = { wordId: true }
  // 当天已结算的词只累计计数；未结算的复习词等交卷再推进 FSRS。
  if (existing && daily.settledAt) {
    const fields = settledPracticeFields(existing, isCorrect, now)
    const { practiceCount, correctCount, lastPractice } = fields
    await tx.vocabularyStat.update({ where, select, data: { practiceCount, correctCount, lastPractice } })
    return toPracticeResult(wordId, type, fields)
  }
  if (existing && daily.wasReview) {
    return toPracticeResult(wordId, type, deferredPracticeFields(existing, daily, now))
  }
  const fields = processPractice(existing ?? {}, isCorrect, now)
  const data = fsrsWriteFields(fields)
  if (existing) await tx.vocabularyStat.update({ where, select, data })
  else await tx.vocabularyStat.create({ select, data: { ...key, ...data } })
  return toPracticeResult(wordId, type, fields)
}

export async function practice(userId: string, dto: PracticeDto): Promise<PracticeResult> {
  return runStudyWrite('practice', tx => practiceInTx(tx, userId, dto), userId, `${userId}:${dto.wordId}`)
}

/** Batch variant for clients that submit a short run of answers together. */
export async function practiceBatch(userId: string, dtos: PracticeDto[]): Promise<PracticeResult[]> {
  if (dtos.length === 0 || dtos.length > 50) throw new Error('Invalid practice batch')
  return runStudyWrite('practice', async tx => {
    const results: PracticeResult[] = []
    for (const dto of dtos) results.push(await practiceInTx(tx, userId, dto))
    return results
  }, userId)
}

export interface ReviewWordsOptions {
  type?: WordType
  bookCode?: string
  limit?: number
}

async function fetchDueStatsByType(
  userId: string,
  options: { wordIds?: string[]; type: WordType; perTypeLimit: number }
) {
  const now = new Date()
  const { wordIds, type, perTypeLimit } = options

  return prisma.vocabularyStat.findMany({
    where: {
      learnerId: userId,
      practiceCount: { gt: 0 },
      type,
      due: { lte: now },
      ...(wordIds ? { wordId: { in: wordIds } } : {})
    },
    include: { word: true },
    orderBy: { due: 'asc' },
    take: perTypeLimit
  })
}

async function getAggregatedDueStats(
  userId: string,
  bookCode: string | undefined,
  perTypeLimit: number
) {
  let wordIds: string[] | undefined
  if (bookCode) {
    const book = await prisma.book.findUnique({
      where: { code: bookCode },
      include: { vocabulary: true }
    })
    if (!book) return []
    wordIds = book.vocabulary.map(bv => bv.wordId)
  }

  const statsByType = await Promise.all(
    TRAINING_TYPES.map(type =>
      fetchDueStatsByType(userId, { wordIds, type, perTypeLimit })
    )
  )

  return dedupeReviewStatsByWord(statsByType.flat())
}

export async function getReviewWords(userId: string, options: ReviewWordsOptions = {}) {
  const now = new Date()
  const { type, bookCode, limit = 50 } = options

  const selected = type
    ? await fetchDueStatsByType(userId, {
        wordIds: bookCode
          ? (await prisma.book.findUnique({
              where: { code: bookCode },
              include: { vocabulary: true }
            }))?.vocabulary.map(bv => bv.wordId)
          : undefined,
        type,
        perTypeLimit: limit
      })
    : (await getAggregatedDueStats(
        userId,
        bookCode,
        Math.max(1, Math.ceil(limit / TRAINING_TYPES.length))
      )).slice(0, limit)

  return selected.map(stat => {
    // FSRS retrievability is the expensive part; build the derived fields once
    // and reuse them for both labels instead of running the scheduler twice.
    const fields = buildFsrsFieldsFromStat(stat, now)
    return {
      ...stat,
      status: getMasteryStatus(fields),
      weakReason: getWeakReason(fields)
    }
  })
}

function dedupeReviewStatsByWord<T extends { wordId: string; due: Date | null }>(stats: T[]): T[] {
  const seen = new Map<string, T>()
  for (const stat of stats) {
    if (!seen.has(stat.wordId)) {
      seen.set(stat.wordId, stat)
    }
  }
  return [...seen.values()]
}

export async function getDueCount(userId: string, bookCode: string, trainingType?: WordType) {
  const now = new Date()
  const book = await prisma.book.findUnique({
    where: { code: bookCode },
    include: { vocabulary: true }
  })
  if (!book) {
    return { dueCount: 0, overdueCount: 0 }
  }

  const dueWords = await prisma.vocabularyStat.findMany({
    where: {
      learnerId: userId,
      wordId: { in: book.vocabulary.map(bv => bv.wordId) },
      practiceCount: { gt: 0 },
      due: { lte: now },
      ...(trainingType ? { type: trainingType } : {})
    },
    select: { wordId: true },
    distinct: ['wordId']
  })

  return { dueCount: dueWords.length, overdueCount: dueWords.length }
}

export async function getTrainingHistory(userId: string, page: number = 1, limit: number = 20) {
  const skip = (page - 1) * limit

  return prisma.trainingRecord.findMany({
    where: { learnerId: userId, type: { in: TRAINING_TYPES } },
    select: {
      id: true,
      wordId: true,
      type: true,
      isCorrect: true,
      createdAt: true,
      word: { select: { id: true, word: true, meaning: true, displayWord: true, phonetic: true } }
    },
    orderBy: { createdAt: 'desc' },
    skip,
    take: limit
  })
}
