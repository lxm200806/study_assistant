import { z } from 'zod'
import { wordTypeSchema } from '../schemas'
import { anyObject } from './common'

export const bookWordSchema = z
  .object({
    id: z.string(),
    word: z.string(),
    kind: z.enum(['word', 'phrase']).optional(),
    meaning: z.string(),
    phonetic: z.string().optional(),
    phoneticUk: z.string().optional(),
    phoneticUs: z.string().optional(),
    englishMeaning: z.string().optional(),
    example: z.string().optional(),
    examples: z.array(z.string()).optional(),
    topic: z.string().optional(),
    tags: z.array(z.string()).optional(),
    senseKey: z.string().optional(),
    senseLabel: z.string().optional(),
    display: z.string().optional(),
    wordClass: z.string().optional()
  })
  .passthrough()

export const bookSessionDataSchema = z
  .object({
    words: z.array(bookWordSchema),
    progress: anyObject.optional(),
    mode: z.string(),
    sessionToken: z.string(),
    /** 智能推荐：今天新词到上限、词书里还有新词时为 true。 */
    newLimitReached: z.boolean().optional(),
    todayNewWords: z.number().int().min(0).optional(),
    dailyNewTarget: z.number().int().min(0).optional(),
    todayStatus: z.enum(['continue_new_words', 'priority_review', 'today_goal_completed', 'today_complete']).optional()
  })
  .passthrough()

export const bookSessionResponseSchema = z.object({
  success: z.literal(true),
  data: bookSessionDataSchema
})

export const screeningQueueDataSchema = z.object({
  bookCode: z.string(),
  skill: z.enum(['reading', 'typing']),
  total: z.number().int(),
  remaining: z.number().int(),
  words: z.array(bookWordSchema)
})

export const screeningQueueResponseSchema = z.object({
  success: z.literal(true),
  data: screeningQueueDataSchema
})

export const screeningAnswerDataSchema = z.object({
  grade: z.enum(['good', 'hard', 'again']),
  skipMastered: z.boolean(),
  inWrongBook: z.boolean(),
  due: z.string().nullable().optional()
})

export const screeningAnswerResponseSchema = z.object({
  success: z.literal(true),
  data: screeningAnswerDataSchema
})

export const bookMapDataSchema = z
  .object({
    book: anyObject.optional(),
    summary: anyObject.optional(),
    byContentType: z.array(anyObject).optional(),
    byTopic: z.array(anyObject).optional(),
    words: z.array(anyObject).optional(),
    weakestTopics: z.array(z.string()).optional()
  })
  .passthrough()

export const bookMapResponseSchema = z.object({
  success: z.literal(true),
  data: bookMapDataSchema
})

export const practiceDataSchema = z
  .object({
    wordId: z.string(),
    type: wordTypeSchema,
    practiceCount: z.number().optional(),
    correctCount: z.number().optional(),
    lastPractice: z.string().nullable().optional(),
    mastery: z.number(),
    due: z.string().nullable().optional(),
    stability: z.number().optional(),
    difficulty: z.number().optional(),
    reps: z.number().optional(),
    lapses: z.number().optional(),
    fsrsState: z.string().optional(),
    lastReview: z.string().nullable().optional(),
    retrievability: z.number().optional(),
    recentLapse: z.boolean().optional(),
    learningSteps: z.number().optional(),
    scheduledDays: z.number().optional(),
    status: z.string().optional(),
    weakReason: z.string().nullable().optional()
  })
  .passthrough()

export const practiceResponseSchema = z.object({
  success: z.literal(true),
  data: practiceDataSchema
})

export const zhidouStatusSchema = z.object({
  balance: z.number(),
  member: z.boolean(),
  canPlay: z.boolean()
})

export const practiceBatchResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    results: z.array(practiceDataSchema),
    zhidou: z.array(zhidouStatusSchema)
  })
})

export const completeSessionDataSchema = z.object({
  newlyCovered: z.number(),
  newlyCoveredWords: z.number().optional(),
  newlyCoveredPhrases: z.number().optional(),
  newWordIds: z.array(z.string()),
  cycleReset: z.boolean(),
  dailyWordCount: z.number().nullable(),
  dailyPhraseCount: z.number().nullable().optional(),
  streak: z.number().nullable()
})

export const completeSessionResponseSchema = z.object({
  success: z.literal(true),
  data: completeSessionDataSchema,
  newlyCovered: z.number()
})

export const bookSummarySchema = z
  .object({
    id: z.string(),
    name: z.string(),
    code: z.string(),
    description: z.string().nullable().optional(),
    level: z.string(),
    /** 总条目数（单词 + 短语）。 */
    wordCount: z.number(),
    singleWordCount: z.number().int(),
    phraseCount: z.number().int(),
    isFree: z.boolean(),
    createdAt: z.string().optional()
  })
  .passthrough()

export const bookListResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(bookSummarySchema)
})

export const bookDetailDataSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    code: z.string(),
    description: z.string().nullable().optional(),
    level: z.string(),
    wordCount: z.number(),
    singleWordCount: z.number().int(),
    phraseCount: z.number().int(),
    words: z.array(bookWordSchema)
  })
  .passthrough()

export const bookDetailResponseSchema = z.object({
  success: z.literal(true),
  data: bookDetailDataSchema
})

export const bookUnitSummarySchema = z
  .object({
    id: z.string(),
    title: z.string(),
    theme: z.string().optional(),
    wordCount: z.number(),
    singleWordCount: z.number().int(),
    phraseCount: z.number().int()
  })
  .passthrough()

export const bookUnitsDataSchema = z
  .object({
    book: bookSummarySchema,
    unitCount: z.number(),
    units: z.array(bookUnitSummarySchema)
  })
  .passthrough()

export const bookUnitsResponseSchema = z.object({
  success: z.literal(true),
  data: bookUnitsDataSchema
})

export const bookUnitDataSchema = z
  .object({
    book: bookSummarySchema,
    unit: bookUnitSummarySchema,
    words: z.array(bookWordSchema)
  })
  .passthrough()

export const bookUnitResponseSchema = z.object({
  success: z.literal(true),
  data: bookUnitDataSchema
})

export const bookPreferencesDataSchema = z.object({
  activeBookCode: z.string(),
  unitBookCode: z.string(),
  dailyNewWordTarget: z.number().int().min(0).max(200)
})

export const bookPreferencesResponseSchema = z.object({
  success: z.literal(true),
  data: bookPreferencesDataSchema
})

export const reviewStatSchema = z
  .object({
    wordId: z.string(),
    type: wordTypeSchema.optional(),
    word: z.string().optional(),
    meaning: z.string().optional(),
    due: z.string().nullable().optional(),
    mastery: z.number().optional(),
    status: z.string().optional(),
    weakReason: z.string().nullable().optional()
  })
  .passthrough()

export const reviewResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(reviewStatSchema)
})

export const trainingHistoryItemSchema = z
  .object({
    id: z.string(),
    wordId: z.string(),
    type: wordTypeSchema,
    isCorrect: z.boolean(),
    createdAt: z.string(),
    word: anyObject.optional()
  })
  .passthrough()

export const historyResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(trainingHistoryItemSchema)
})

export const vocabListResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(bookWordSchema)
})

export const vocabDetailResponseSchema = z.object({
  success: z.literal(true),
  data: bookWordSchema
})

export const vocabStatsResponseSchema = z.object({
  success: z.literal(true),
  data: anyObject
})

export const wordScoreEntrySchema = z.object({
  wordId: z.string(),
  word: z.string(),
  meaning: z.string(),
  score: z.number(),
  label: z.string(),
  recognizeScore: z.number(),
  writeScore: z.number(),
  typingScore: z.number(),
  todayScore: z.number(),
  practiced: z.boolean(),
  updatedAt: z.string(),
  dueInDays: z.number().int().nullable(),
  recognizeDueInDays: z.number().int().nullable(),
  writeDueInDays: z.number().int().nullable(),
  battery: z.number().int().min(0).max(100).nullable()
})

export const wordScoresResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    summary: z.object({
      totalScore: z.number(),
      todayScore: z.number(),
      practicedWords: z.number(),
      todayWords: z.number(),
      masteredWords: z.number(),
      bands: z.object({
        mastered: z.number(),
        proficient: z.number(),
        familiar: z.number(),
        understanding: z.number(),
        weak: z.number()
      })
    }),
    words: z.array(wordScoreEntrySchema),
    pagination: z.object({
      total: z.number(),
      limit: z.number(),
      offset: z.number()
    })
  })
})

export const globalMapResponseSchema = z.object({
  success: z.literal(true),
  data: anyObject
})

export const bookProgressResponseSchema = z.object({
  success: z.literal(true),
  data: anyObject
})

export const dueCountResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    dueCount: z.number(),
    overdueCount: z.number()
  })
})

export const bookRandomResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(bookWordSchema)
})
