import { z } from 'zod'

export const readingAnalyzeBodySchema = z.object({
  text: z.string().trim().min(20, '文章太短').max(20_000, '文章太长，请分段分析')
})

export type ReadingAnalyzeBody = z.infer<typeof readingAnalyzeBodySchema>
