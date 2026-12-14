import prisma from '../prisma/client'
import { runSerializable } from '../prisma/tx'
import { assertBookAccess } from './book-access.service'
import { getBookByCode } from './book.service'
import { fsrsWriteFields, processPracticeWithRating } from './review-engine.service'
import { gradeScreeningAnswer, placeScreeningAnswer, type ScreenSkill } from './screening-logic'
import { recordDailyReviewAttemptInTx } from './daily-review.service'
import { applyScoreForDailyRowInTx } from './word-score.service'
import { formatBookWord } from '../utils/wordFormat'
import { todayKey } from '../utils/date-key'

export type { ScreenSkill }

export interface ScreenAnswerInput {
  bookCode: string
  wordId: string
  skill: ScreenSkill
  firstTryCorrect: boolean
  eventuallyCorrect?: boolean
}

const SCREEN_TYPING_MODE = 'recall'

function emptyStat() {
  return {
    practiceCount: 0,
    correctCount: 0,
    reps: 0,
    lapses: 0,
    fsrsState: 'New',
    recentLapse: false
  }
}

async function practicedWordIds(
  learnerId: string,
  wordIds: string[],
  skill: ScreenSkill
): Promise<Set<string>> {
  if (!wordIds.length) return new Set()
  if (skill === 'typing') {
    const [typingRows, writingRows] = await Promise.all([
      prisma.typingModeStat.findMany({
        where: { learnerId, wordId: { in: wordIds }, practiceCount: { gt: 0 } },
        select: { wordId: true }
      }),
      // 拼读的默写/听写会镜像到「会写」；在别处练过写的词也不再重复筛选。
      prisma.vocabularyStat.findMany({
        where: {
          learnerId,
          wordId: { in: wordIds },
          type: 'writing',
          practiceCount: { gt: 0 }
        },
        select: { wordId: true }
      })
    ])
    return new Set([...typingRows, ...writingRows].map(row => row.wordId))
  }
  const rows = await prisma.vocabularyStat.findMany({
    where: {
      learnerId,
      wordId: { in: wordIds },
      type: 'reading',
      practiceCount: { gt: 0 }
    },
    select: { wordId: true }
  })
  return new Set(rows.map(row => row.wordId))
}

/**
 * 快速筛选按书序取还没练过的词；已掌握、错词本和已经练过的词都不再出现。
 * 筛选是一次性摸底，不替代智能推荐的日常复习。
 */
export async function getScreenQueue(
  learnerId: string,
  bookCode: string,
  skill: ScreenSkill,
  count: number
) {
  await assertBookAccess(learnerId, bookCode)
  const book = await getBookByCode(bookCode)
  if (!book) throw new Error('Book not found')

  const wordIds = book.vocabulary.map(link => link.wordId)
  const reviewSkill = skill === 'typing' ? 'typing' : 'reading'
  const [marks, practiced, practicedToday] = await Promise.all([
    wordIds.length
      ? prisma.learnerWordMark.findMany({
          where: { learnerId, wordId: { in: wordIds } },
          select: { wordId: true, skipMastered: true, inWrongBook: true }
        })
      : Promise.resolve([]),
    practicedWordIds(learnerId, wordIds, skill),
    wordIds.length
      ? prisma.dailyWordReview.findMany({
          where: {
            learnerId,
            wordId: { in: wordIds },
            skill: reviewSkill,
            date: todayKey()
          },
          select: { wordId: true }
        })
      : Promise.resolve([])
  ])

  const blocked = new Set([
    ...marks
      .filter(mark => mark.skipMastered || mark.inWrongBook)
      .map(mark => mark.wordId),
    // 今天已经在智能练习里出现过的词，不再进入快速筛选。
    ...practicedToday.map(row => row.wordId)
  ])
  const available = book.vocabulary
    .filter(link => !blocked.has(link.wordId) && !practiced.has(link.wordId))
    .sort((a, b) => a.sortOrder - b.sortOrder)
  const limit = Math.min(100, Math.max(1, Math.floor(count)))
  const selected = available.slice(0, limit)

  return {
    bookCode,
    skill,
    total: available.length,
    remaining: Math.max(0, available.length - selected.length),
    words: selected.map(link => formatBookWord(link))
  }
}

export async function submitScreenAnswer(
  learnerId: string,
  input: ScreenAnswerInput
) {
  const firstTryCorrect = !!input.firstTryCorrect
  const eventuallyCorrect = firstTryCorrect || !!input.eventuallyCorrect
  const { name } = gradeScreeningAnswer(firstTryCorrect, eventuallyCorrect)
  const placement = placeScreeningAnswer(firstTryCorrect, eventuallyCorrect)
  const now = new Date()

  await assertBookAccess(learnerId, input.bookCode)
  const book = await getBookByCode(input.bookCode)
  if (!book) throw new Error('Book not found')
  const link = book.vocabulary.find(item => item.wordId === input.wordId)
  if (!link) throw new Error('WORD_NOT_FOUND')

  const result = await runSerializable(async tx => {
    const existingMark = await tx.learnerWordMark.findUnique({
      where: { learnerId_wordId: { learnerId, wordId: input.wordId } }
    })
    // 一次选对不永久跳过，到期后再复习。最终没对进入错词本。
    const inWrongBook = eventuallyCorrect
      ? firstTryCorrect
        ? false
        : (existingMark?.inWrongBook ?? false)
      : true
    const flags = {
      favorite: existingMark?.favorite ?? false,
      skipMastered: existingMark?.skipMastered ?? false,
      inWrongBook,
      wrongSource: inWrongBook
        ? eventuallyCorrect
          ? (existingMark?.wrongSource || '')
          : 'word'
        : '',
      wrongStreak: inWrongBook ? (existingMark?.wrongStreak ?? 0) : 0
    }
    await tx.learnerWordMark.upsert({
      where: { learnerId_wordId: { learnerId, wordId: input.wordId } },
      create: { learnerId, wordId: input.wordId, ...flags },
      update: flags
    })

    if (input.skill === 'typing') {
      const existing = await tx.typingModeStat.findUnique({
        where: {
          learnerId_wordId_mode: {
            learnerId,
            wordId: input.wordId,
            mode: SCREEN_TYPING_MODE
          }
        }
      })
      const next = processPracticeWithRating(
        existing ?? emptyStat(),
        placement.schedule,
        eventuallyCorrect,
        now
      )
      const schedule = fsrsWriteFields(next)
      await tx.typingModeStat.upsert({
        where: {
          learnerId_wordId_mode: {
            learnerId,
            wordId: input.wordId,
            mode: SCREEN_TYPING_MODE
          }
        },
        update: schedule,
        create: {
          learnerId,
          wordId: input.wordId,
          mode: SCREEN_TYPING_MODE,
          ...schedule
        }
      })
      // 和默写/听写一致：拼读调度同步镜像到「会写」统计。
      const { practiceCount: _practiceCount, correctCount: _correctCount, ...writingSchedule } = schedule
      await tx.vocabularyStat.upsert({
        where: {
          learnerId_wordId_type: {
            learnerId,
            wordId: input.wordId,
            type: 'writing'
          }
        },
        create: {
          learnerId,
          wordId: input.wordId,
          type: 'writing',
          practiceCount: 1,
          correctCount: eventuallyCorrect ? 1 : 0,
          ...writingSchedule
        },
        update: {
          practiceCount: { increment: 1 },
          ...(eventuallyCorrect ? { correctCount: { increment: 1 } } : {}),
          ...writingSchedule
        }
      })
      // 筛选已经落过一次 FSRS，写一条当天已结算的聚合行：
      // 今天不再结算第二次；Hard/Again 仍留在智能队列里补救。
      const daily = await recordDailyReviewAttemptInTx(tx, {
        learnerId,
        wordId: input.wordId,
        skill: 'typing',
        isCorrect: placement.lastCorrect,
        firstTryCorrect,
        allowRepeat: placement.allowRepeat,
        hadPriorPractice: (existing?.practiceCount ?? 0) > 0,
        mode: SCREEN_TYPING_MODE,
        now
      })
      await tx.dailyWordReview.update({
        where: {
          learnerId_wordId_skill_date: {
            learnerId: daily.learnerId,
            wordId: daily.wordId,
            skill: daily.skill,
            date: daily.date
          }
        },
        data: { settledAt: now }
      })
      // 筛选的评级包含 Hard（改对），日聚合行只保存 firstTry，必须用筛选评级落分。
      await applyScoreForDailyRowInTx(tx, daily, now, name)
      return { due: next.due, flags }
    }

    const existing = await tx.vocabularyStat.findUnique({
      where: {
        learnerId_wordId_type: {
          learnerId,
          wordId: input.wordId,
          type: 'reading'
        }
      }
    })
    const next = processPracticeWithRating(
      existing ?? emptyStat(),
      placement.schedule,
      eventuallyCorrect,
      now
    )
    await tx.vocabularyStat.upsert({
      where: {
        learnerId_wordId_type: {
          learnerId,
          wordId: input.wordId,
          type: 'reading'
        }
      },
      update: fsrsWriteFields(next),
      create: {
        learnerId,
        wordId: input.wordId,
        type: 'reading',
        ...fsrsWriteFields(next)
      }
    })
    // 筛选已经落过一次 FSRS，写一条当天已结算的聚合行：
    // 今天不再结算第二次；Hard/Again 仍留在智能队列里补救。
    const daily = await recordDailyReviewAttemptInTx(tx, {
      learnerId,
      wordId: input.wordId,
      skill: 'reading',
      isCorrect: placement.lastCorrect,
      firstTryCorrect,
      allowRepeat: placement.allowRepeat,
      hadPriorPractice: (existing?.practiceCount ?? 0) > 0,
      now
    })
    await tx.dailyWordReview.update({
      where: {
        learnerId_wordId_skill_date: {
          learnerId: daily.learnerId,
          wordId: daily.wordId,
          skill: daily.skill,
          date: daily.date
        }
      },
      data: { settledAt: now }
    })
    // 筛选已经按 Good/Hard/Again 落过一次 FSRS，分数用同一评级立即结算。
    await applyScoreForDailyRowInTx(tx, daily, now, name)
    return { due: next.due, flags }
  })

  return {
    grade: name,
    skipMastered: result.flags.skipMastered,
    inWrongBook: result.flags.inWrongBook,
    due: result.due
  }
}
