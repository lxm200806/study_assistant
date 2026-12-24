import { z } from 'zod'
import { anyObject } from './common'

export const chineseTodayResponseSchema = z
  .object({
    today: z.string(),
    items: z.array(anyObject),
    due: z.number().optional(),
    fresh: z.number().optional(),
    tasks: z.number().optional(),
    cards: z.number().optional(),
    courseName: z.string().optional(),
    mode: z.string(),
    modes: z.array(anyObject).optional(),
    modeCounts: z.record(z.string(), z.number()).optional(),
    dailyMinutes: z.number().optional()
  })
  .passthrough()

export const chineseReviewResponseSchema = z
  .object({
    answer: z.string().optional(),
    lines: z.array(z.string()).optional(),
    correct: z.boolean().optional(),
    quality: z.number().optional(),
    state: anyObject.optional(),
    isNew: z.boolean().optional(),
    mode: z.string().optional(),
    updateSm2: z.boolean().optional(),
    revealed: z.boolean().optional()
  })
  .passthrough()

/** 语文接口直接返回业务对象，不包 success/data。 */
export const chineseObjectResponseSchema = anyObject
export const chineseArrayResponseSchema = z.array(anyObject)
