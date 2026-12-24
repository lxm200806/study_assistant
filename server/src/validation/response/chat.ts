import { z } from 'zod'
import { anyObject } from './common'

export const chatSendDataSchema = z
  .object({
    userMessage: z.string(),
    aiResponse: z.string(),
    matchedWords: z.array(anyObject),
    remainingFree: z.number().optional(),
    usedFallback: z.boolean().optional()
  })
  .passthrough()

export const chatSendResponseSchema = z.object({
  success: z.literal(true),
  data: chatSendDataSchema
})

export const chatHistoryResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(
    z
      .object({
        id: z.string(),
        role: z.string(),
        content: z.string(),
        mode: z.string().nullable().optional(),
        createdAt: z.string()
      })
      .passthrough()
  )
})

export const chatQuotaResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    remaining: z.number(),
    isPremium: z.boolean(),
    limitValue: z.number().nullable(),
    period: z.string().nullable()
  })
})
