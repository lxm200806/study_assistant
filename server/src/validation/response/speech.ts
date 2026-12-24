import { z } from 'zod'
import { anyObject } from './common'

export const speechResponseSchema = z.object({
  success: z.literal(true),
  data: anyObject
})
