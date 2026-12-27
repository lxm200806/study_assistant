import { z } from 'zod'

export const readingPassagesResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(z.object({ id: z.string(), level: z.string(), title: z.string(), body: z.string() }))
})

export const readingAnalyzeResponseSchema = z.object({
  success: z.literal(true),
  data: z.union([
    z.object({ needTest: z.literal(true) }),
    z.object({
      needTest: z.literal(false),
      coverage: z.number().int(),
      level: z.enum(['easy', 'comfortable', 'supported', 'hard']),
      tokens: z.number().int(),
      unknownCount: z.number().int(),
      vocabulary: z.number().int(),
      locked: z.boolean(),
      unknownWords: z.array(
        z.object({
          wordId: z.string(),
          word: z.string(),
          meaning: z.string(),
          count: z.number().int(),
          lists: z.array(z.string())
        })
      ),
      lists: z.array(z.object({ code: z.string(), label: z.string(), size: z.number().int(), known: z.number().int() }))
    })
  ])
})
