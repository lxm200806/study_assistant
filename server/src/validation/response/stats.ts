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

export const weeklyReportResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    totalWords: z.number().int(),
    totalPhrases: z.number().int(),
    activeDays: z.number().int(),
    streak: z.number().int(),
    accuracy: z.number().int(),
    practiceCount: z.number().int()
  })
})
