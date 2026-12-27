import { z } from 'zod'

export const feedbackCategorySchema = z.enum(['bug', 'suggestion', 'content', 'payment', 'other'])

export const feedbackCreateBodySchema = z.object({
  category: feedbackCategorySchema.optional().default('other'),
  content: z.string().trim().min(1, '请填写反馈内容').max(1000, '反馈内容最多 1000 字'),
  contact: z.string().trim().max(100, '联系方式过长').optional().default('')
})

export type FeedbackCreateBody = z.infer<typeof feedbackCreateBodySchema>
export type FeedbackCategory = z.infer<typeof feedbackCategorySchema>
