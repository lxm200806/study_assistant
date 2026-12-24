import { z } from 'zod'

export const anyObject = z.record(z.string(), z.any())

export const simpleSuccessResponseSchema = z.object({
  success: z.literal(true)
})

export const anyDataResponseSchema = z.object({
  success: z.literal(true),
  data: anyObject
})
