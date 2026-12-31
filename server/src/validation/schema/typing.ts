import { z } from 'zod'

export const typingModeSchema = z.enum(['follow', 'dictation', 'self', 'recall'])
/** list：按 wordIds 指定单词（周报里的「听写卡住的词」）。 */
export const typingSourceSchema = z.enum(['smart', 'wrong', 'favorite', 'random', 'list'])

export const typingQueueQuerySchema = z.object({
  source: typingSourceSchema.default('smart'),
  mode: typingModeSchema.default('follow'),
  count: z.coerce.number().int().min(1).max(50).default(20),
  bookCode: z.string().trim().min(1).max(64).optional(),
  includeMastered: z.enum(['0', '1', 'true', 'false']).optional(),
  allBooks: z.enum(['0', '1', 'true', 'false']).optional(),
  extraNew: z.enum(['0', '1', 'true', 'false']).optional(),
  /** source=list 时的单词 id，逗号分隔 */
  wordIds: z.string().max(2000).optional()
})

export const typingSummaryQuerySchema = z.object({
  bookCode: z.string().trim().min(1, '缺少 bookCode').max(64),
  mode: typingModeSchema.default('follow')
})

export const typingAnswerBodySchema = z.object({
  wordId: z.string().min(1, '缺少 wordId'),
  isCorrect: z.boolean(),
  mode: typingModeSchema.optional()
})

export const typingAnswerBatchBodySchema = z.object({
  items: z.array(typingAnswerBodySchema).min(1).max(50)
})

export const typingMarkBodySchema = z.object({
  wordId: z.string().min(1, '缺少 wordId'),
  favorite: z.boolean().optional(),
  skipMastered: z.boolean().optional()
})

export const typingActivityBodySchema = z.object({
  count: z.coerce.number().int().min(0).max(10_000)
})

export const typingHistoryQuerySchema = z.object({
  end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD'),
  days: z.coerce.number().int().min(7).max(140).default(112)
})

export const typingSessionBodySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD'),
  durationMs: z.coerce.number().int().min(0).max(2 * 60 * 60 * 1000),
  typedChars: z.coerce.number().int().min(0).max(20_000),
  correctChars: z.coerce.number().int().min(0).max(20_000),
  itemCount: z.coerce.number().int().min(1).max(200),
  correctCount: z.coerce.number().int().min(0).max(200),
  kind: z.enum(['words', 'article'])
})

export const typingArticleAnswerBodySchema = z.object({
  articleKey: z.string().min(1),
  sentenceIndex: z.coerce.number().int().min(0),
  isCorrect: z.boolean(),
  linear: z.boolean().optional()
})

export const typingDueQuerySchema = z.object({
  count: z.coerce.number().int().min(1).max(50).default(20)
})

export type TypingQueueQuery = z.infer<typeof typingQueueQuerySchema>
export type TypingSummaryQuery = z.infer<typeof typingSummaryQuerySchema>
export type TypingAnswerBody = z.infer<typeof typingAnswerBodySchema>
export type TypingAnswerBatchBody = z.infer<typeof typingAnswerBatchBodySchema>
export type TypingMarkBody = z.infer<typeof typingMarkBodySchema>
export type TypingActivityBody = z.infer<typeof typingActivityBodySchema>
export type TypingHistoryQuery = z.infer<typeof typingHistoryQuerySchema>
export type TypingSessionBody = z.infer<typeof typingSessionBodySchema>
export type TypingArticleAnswerBody = z.infer<typeof typingArticleAnswerBodySchema>
export type TypingDueQuery = z.infer<typeof typingDueQuerySchema>
