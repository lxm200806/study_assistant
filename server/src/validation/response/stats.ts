import { z } from 'zod'

export const dailyStatsResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    date: z.string(),
    wordCount: z.number().int(),
    phraseCount: z.number().int(),
    goal: z.number().int(),
    streak: z.number().int(),
    progress: z.number().int()
  })
})

const weekSummarySchema = z.object({
  activeDays: z.number().int(),
  minutes: z.number().int(),
  newWords: z.number().int(),
  remembered: z.number().int(),
  practicedWords: z.number().int(),
  accuracy: z.number().int().nullable()
})

export const weeklyReportResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    weekStart: z.string(),
    weekEnd: z.string(),
    isCurrent: z.boolean(),
    streak: z.number().int(),
    current: weekSummarySchema,
    previous: weekSummarySchema,
    days: z.array(z.object({ date: z.string(), words: z.number().int(), minutes: z.number().int() })),
    stuckWords: z.array(z.object({ wordId: z.string(), word: z.string(), meaning: z.string(), wrong: z.number().int() })),
    advice: z.object({
      type: z.enum(['start', 'dictation', 'more_days', 'keep']),
      text: z.string(),
      wordIds: z.array(z.string())
    })
  })
})
