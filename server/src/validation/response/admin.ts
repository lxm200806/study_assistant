import { z } from 'zod'
import { anyObject } from './common'

export const adminResponseSchema = z.object({
  success: z.literal(true),
  data: anyObject
})
