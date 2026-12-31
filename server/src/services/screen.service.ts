import prisma from '../prisma/client'
import { Prisma } from '@prisma/client'
import { runSerializable } from '../prisma/tx'
import { assertBookAccess } from './book-access.service'
import { getBookByCode } from './book.service'
import { settledPracticeFields, recordDailyReviewAttemptInTx } from './daily-review.service'
import { gradeScreeningAnswer, placeScreeningAnswer, type ScreenSkill } from './screening-logic'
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
 * 闂婎偄娴傞崑濠囧焵椤掑倸鏋旈柣鈽嗗亰閺屽懏寰勭€ｎ亞妯嗘繛鎴炴缁犳垹鑺遍銏犵煑闁哄稁鍓涚粻閿嬬箾瀹€瀣？缂侇喖鏈濠氬炊閳哄倻鏆犻柣鐘叉搐缁嬪嫮妲愰崡鐑嗗晠闁告瑥顦粭渚€鏌熺€癸附澹嬮崑鎾寸瑹閳ь剟寮繝鍕珰鐎广儱妫欓幏閬嶆煕濠婂啳瀚伴柛鎴磿缁辨帟绠涢弴鐘电厐闁哄鏅涘ú銊モ枔閹寸姵瀚氱€广儱顦崢鏉戔槈閹惧磭孝闁哥啿鍋撻梺鍛婂灱濞咃綁鐛崶顒€违? * 缂備焦绋掗惄顖炲焵椤掆偓椤︽澘危閸涘﹦鈻旈柍褜鍓欓埢搴ㄥ焺閸愶絽浜剧憸搴ㄥ箠濠婂嫭鍎熼柡鍥朵簽缁€澶娾槈閹惧磭校婵炲瓨绋掔粋鎺楁晲閸℃﹩浠梺鐓庣枃婵倗鏁ぐ鎺撳殥闁归偊鍠楅悾閬嶆煛閸愶箑鍔氶柣鏍煐瀵板嫬顓奸崟顓犳闂? */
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
  await assertBookAccess(learnerId, input.bookCode)
  const book = await getBookByCode(input.bookCode)
  if (!book) throw new Error('Book not found')
  const link = book.vocabulary.find(item => item.wordId === input.wordId)
  if (!link) throw new Error('WORD_NOT_FOUND')

  const result = await runSerializable(tx => submitScreenAnswerInTx(tx, learnerId, input, new Date(), placement))

  return {
    grade: name,
    skipMastered: result.flags.skipMastered,
    inWrongBook: result.flags.inWrongBook,
    due: result.due
  }
}

async function submitScreenAnswerInTx(
  tx: Prisma.TransactionClient,
  learnerId: string,
  input: ScreenAnswerInput,
  now: Date,
  placement: ReturnType<typeof placeScreeningAnswer>
) {
    const firstTryCorrect = !!input.firstTryCorrect
    const eventuallyCorrect = firstTryCorrect || !!input.eventuallyCorrect
    const existingMark = await tx.learnerWordMark.findUnique({
      where: { learnerId_wordId: { learnerId, wordId: input.wordId } }
    })
    const inWrongBook = eventuallyCorrect
      ? firstTryCorrect ? false : (existingMark?.inWrongBook ?? false)
      : true
    const flags = {
      favorite: existingMark?.favorite ?? false,
      skipMastered: existingMark?.skipMastered ?? false,
      inWrongBook,
      wrongSource: inWrongBook
        ? (eventuallyCorrect ? (existingMark?.wrongSource || '') : 'word')
        : '',
      wrongStreak: inWrongBook ? (existingMark?.wrongStreak ?? 0) : 0
    }
    await tx.learnerWordMark.upsert({
      where: { learnerId_wordId: { learnerId, wordId: input.wordId } },
      create: { learnerId, wordId: input.wordId, ...flags },
      update: flags
    })

    const skill: 'typing' | 'reading' = input.skill === 'typing' ? 'typing' : 'reading'
    const existing = input.skill === 'typing'
      ? await tx.typingModeStat.findUnique({
          where: { learnerId_wordId_mode: { learnerId, wordId: input.wordId, mode: SCREEN_TYPING_MODE } }
        })
      : await tx.vocabularyStat.findUnique({
          where: { learnerId_wordId_type: { learnerId, wordId: input.wordId, type: 'reading' } }
        })
    const counters = settledPracticeFields(existing, eventuallyCorrect, now)

    if (input.skill === 'typing') {
      await tx.typingModeStat.upsert({
        where: { learnerId_wordId_mode: { learnerId, wordId: input.wordId, mode: SCREEN_TYPING_MODE } },
        update: {
          practiceCount: counters.practiceCount,
          correctCount: counters.correctCount,
          lastPractice: counters.lastPractice
        },
        create: {
          learnerId,
          wordId: input.wordId,
          mode: SCREEN_TYPING_MODE,
          practiceCount: counters.practiceCount,
          correctCount: counters.correctCount,
          lastPractice: counters.lastPractice,
          score: 0,
          scoreSuccesses: 0,
          wrongStreak: 0,
          wrongStreakHigh: false,
          due: null,
          stability: 0,
          difficulty: 0,
          reps: 0,
          lapses: 0,
          fsrsState: 'New',
          lastReview: null,
          retrievability: 0,
          recentLapse: false,
          learningSteps: 0,
          scheduledDays: 0
        }
      })
      await tx.vocabularyStat.upsert({
        where: { learnerId_wordId_type: { learnerId, wordId: input.wordId, type: 'writing' } },
        create: {
          learnerId,
          wordId: input.wordId,
          type: 'writing',
          practiceCount: 1,
          correctCount: eventuallyCorrect ? 1 : 0,
          lastPractice: now,
          score: 0,
          scoreSuccesses: 0,
          wrongStreak: 0,
          wrongStreakHigh: false,
          due: null,
          stability: 0,
          difficulty: 0,
          reps: 0,
          lapses: 0,
          fsrsState: 'New',
          lastReview: null,
          retrievability: 0,
          recentLapse: false,
          learningSteps: 0,
          scheduledDays: 0
        },
        update: {
          practiceCount: { increment: 1 },
          ...(eventuallyCorrect ? { correctCount: { increment: 1 } } : {}),
          lastPractice: now
        }
      })
    } else {
      await tx.vocabularyStat.upsert({
        where: { learnerId_wordId_type: { learnerId, wordId: input.wordId, type: 'reading' } },
        update: {
          practiceCount: counters.practiceCount,
          correctCount: counters.correctCount,
          lastPractice: counters.lastPractice
        },
        create: {
          learnerId,
          wordId: input.wordId,
          type: 'reading',
          practiceCount: counters.practiceCount,
          correctCount: counters.correctCount,
          lastPractice: counters.lastPractice,
          score: 0,
          scoreSuccesses: 0,
          wrongStreak: 0,
          wrongStreakHigh: false,
          due: null,
          stability: 0,
          difficulty: 0,
          reps: 0,
          lapses: 0,
          fsrsState: 'New',
          lastReview: null,
          retrievability: 0,
          recentLapse: false,
          learningSteps: 0,
          scheduledDays: 0
        }
      })
    }

    await recordDailyReviewAttemptInTx(tx, {
      learnerId,
      wordId: input.wordId,
      skill,
      isCorrect: eventuallyCorrect,
      firstTryCorrect,
      allowRepeat: placement.allowRepeat,
      hadPriorPractice: (existing?.practiceCount ?? 0) > 0,
      mode: input.skill === 'typing' ? SCREEN_TYPING_MODE : undefined,
      now
    })
    return { due: existing?.due ?? null, flags }
}

export async function submitScreenAnswerBatch(
  learnerId: string,
  items: ScreenAnswerInput[]
) {
  if (items.length === 0 || items.length > 50) throw new Error('Invalid answer batch')
  const books = new Map<string, Awaited<ReturnType<typeof getBookByCode>>>()
  for (const item of items) {
    if (!books.has(item.bookCode)) {
      await assertBookAccess(learnerId, item.bookCode)
      const book = await getBookByCode(item.bookCode)
      if (!book) throw new Error('Book not found')
      books.set(item.bookCode, book)
    }
    if (!books.get(item.bookCode)?.vocabulary.some(link => link.wordId === item.wordId)) {
      throw new Error('WORD_NOT_FOUND')
    }
  }
  return runSerializable(async tx => {
    const results = []
    for (const item of items) {
      const firstTryCorrect = !!item.firstTryCorrect
      const eventuallyCorrect = firstTryCorrect || !!item.eventuallyCorrect
      const { name } = gradeScreeningAnswer(firstTryCorrect, eventuallyCorrect)
      const placement = placeScreeningAnswer(firstTryCorrect, eventuallyCorrect)
      const result = await submitScreenAnswerInTx(tx, learnerId, item, new Date(), placement)
      results.push({
        grade: name,
        skipMastered: result.flags.skipMastered,
        inWrongBook: result.flags.inWrongBook,
        due: result.due
      })
    }
    return results
  })
}
