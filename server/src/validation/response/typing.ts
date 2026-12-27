import { z } from 'zod'
import { anyObject } from './common'

export const typingWordSchema = z
  .object({
    id: z.string(),
    word: z.string(),
    meaning: z.string(),
    phonetic: z.string().optional(),
    phoneticUk: z.string().optional(),
    phoneticUs: z.string().optional(),
    favorite: z.boolean().optional(),
    skipMastered: z.boolean().optional(),
    inWrongBook: z.boolean().optional(),
    due: z.string().nullable().optional(),
    practiced: z.boolean().optional(),
    recentLapse: z.boolean().optional(),
    senseKey: z.string().optional(),
    senseLabel: z.string().optional(),
    display: z.string().optional(),
    wordClass: z.string().optional()
  })
  .passthrough()

export const typingQueueDataSchema = z
  .object({
    source: z.string(),
    mode: z.string(),
    scopedToBook: z.boolean(),
    bookCode: z.string().nullable().optional(),
    words: z.array(typingWordSchema),
    missing: z.array(z.string()).optional(),
    rejected: z.array(anyObject).optional(),
    sessionToken: z.string().optional(),
    newLimitReached: z.boolean().optional()
  })
  .passthrough()

export const typingQueueResponseSchema = z.object({
  success: z.literal(true),
  data: typingQueueDataSchema
})

export const typingAnswerDataSchema = z
  .object({
    review: anyObject,
    favorite: z.boolean(),
    skipMastered: z.boolean(),
    inWrongBook: z.boolean(),
    wrongSource: z.string().optional(),
    wrongStreak: z.number().optional()
  })
  .passthrough()

export const typingAnswerResponseSchema = z.object({
  success: z.literal(true),
  data: typingAnswerDataSchema
})

export const typingFlushReviewsResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ settled: z.number().int() })
})

export const typingSummaryResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    bookCode: z.string(),
    mode: z.string(),
    bookWords: z.number(),
    due: z.number(),
    unseen: z.number(),
    skipped: z.number(),
    wrong: z.number(),
    favorite: z.number()
  })
})

export const typingListsResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(
    z
      .object({
        id: z.string(),
        name: z.string(),
        count: z.number(),
        createdAt: z.string()
      })
      .passthrough()
  )
})

export const typingCreateListResponseSchema = z.object({
  success: z.literal(true),
  data: z
    .object({
      id: z.string(),
      name: z.string(),
      count: z.number(),
      linked: z.number(),
      created: z.number(),
      matched: z.number(),
      missing: z.array(z.string()),
      rejected: z.array(anyObject)
    })
    .passthrough()
})

export const typingDeleteListResponseSchema = z.object({
  success: z.literal(true)
})

export const typingMarkResponseSchema = z.object({
  success: z.literal(true),
  data: z
    .object({
      wordId: z.string(),
      favorite: z.boolean(),
      skipMastered: z.boolean(),
      inWrongBook: z.boolean(),
      wrongSource: z.string().optional(),
      wrongStreak: z.number().optional()
    })
    .passthrough()
})

export const typingActivityResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ recorded: z.number() })
})

export const typingHistoryResponseSchema = z.object({
  success: z.literal(true),
  data: anyObject
})

export const typingSessionResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    id: z.string(),
    date: z.string(),
    charsPerMinute: z.number()
  })
})

export const typingArticlesResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(anyObject)
})

export const typingArticleResponseSchema = z.object({
  success: z.literal(true),
  data: anyObject
})

export const typingDueArticlesResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    total: z.number(),
    sentences: z.array(anyObject)
  })
})

export const typingArticleAnswerResponseSchema = z.object({
  success: z.literal(true),
  data: anyObject
})

export const typingDeleteResponseSchema = z.object({
  success: z.literal(true)
})
