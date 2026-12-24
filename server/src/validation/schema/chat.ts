import { z } from 'zod'

export const chatSendBodySchema = z.object({
  content: z.string().trim().min(1, '消息不能为空').max(2_000),
  bookCode: z.string().trim().min(1).max(64).optional(),
  mode: z.enum(['free', 'challenge', 'roleplay']).optional(),
  scenario: z.string().trim().max(200).optional()
})

export const chatHistoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
})

export type ChatSendBody = z.infer<typeof chatSendBodySchema>
export type ChatHistoryQuery = z.infer<typeof chatHistoryQuerySchema>
