import { z } from 'zod'

export const wordTypeSchema = z.enum(['listening', 'speaking', 'reading', 'writing'])
export const sessionModeSchema = z.enum(['coverage', 'smart', 'weak', 'review', 'unit'])

// A session is intentionally bounded: larger sessions create large in-memory candidate
// sets and hold the study-write gate for too long. The client can request another
// session when it needs more words.
export const MAX_BOOK_SESSION_WORDS = 200
export const MAX_BOOK_SESSION_EXCLUDE_IDS = 2_000

export const bookSessionQuerySchema = z.object({
  count: z.coerce.number().int().min(1).max(MAX_BOOK_SESSION_WORDS).default(10),
  mode: sessionModeSchema.default('coverage'),
  type: wordTypeSchema.optional(),
  topic: z.string().trim().max(80).optional(),
  unit: z.string().trim().max(80).optional(),
  exclude: z.string().max(MAX_BOOK_SESSION_EXCLUDE_IDS * 80).optional(),
  extraNew: z.enum(['0', '1', 'true', 'false']).optional()
})

export const bookMapQuerySchema = z.object({
  type: wordTypeSchema.optional()
})

export const bookMapPageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  filter: z.enum(['all', 'new', 'learning', 'mastered']).default('all'),
  q: z.string().trim().max(64).optional()
})

export const screeningSkillSchema = z.enum(['reading', 'typing'])

export const screeningQueueQuerySchema = z.object({
  bookCode: z.string().trim().min(1).max(64),
  skill: screeningSkillSchema.default('reading'),
  count: z.coerce.number().int().min(1).max(100).default(20)
})

export const screeningAnswerBodySchema = z.object({
  bookCode: z.string().trim().min(1).max(64),
  wordId: z.string().min(1),
  skill: screeningSkillSchema,
  firstTryCorrect: z.boolean(),
  eventuallyCorrect: z.boolean().optional()
})

export const screeningAnswerBatchBodySchema = z.object({
  items: z.array(screeningAnswerBodySchema).min(1).max(50)
})

export const bookCodeParamsSchema = z.object({
  code: z.string().trim().min(1, '缺少词书编码').max(64)
})

export const bookPreferencesBodySchema = z
  .object({
    activeBookCode: z.string().trim().min(1, '缺少词书编码').max(64).optional(),
    unitBookCode: z.string().trim().max(64).optional(),
    dailyNewWordTarget: z.number().int().min(0).max(200).optional()
  })
  .refine(value => value.activeBookCode !== undefined || value.unitBookCode !== undefined || value.dailyNewWordTarget !== undefined, {
    message: 'activeBookCode or unitBookCode is required',
    path: ['activeBookCode']
  })

export const bookUnitParamsSchema = z.object({
  code: z.string().trim().min(1, '缺少词书编码').max(64),
  unitId: z.string().trim().min(1, '缺少单元 ID').max(120)
})

export const reviewQuerySchema = z.object({
  type: wordTypeSchema.optional(),
  bookCode: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50)
})

export const historyQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
})

export const practiceBodySchema = z.object({
  wordId: z.string().min(1, '缺少 wordId'),
  type: wordTypeSchema,
  isCorrect: z.boolean(),
  familiar: z.boolean().optional()
})

export const practiceBatchBodySchema = z.object({
  items: z.array(practiceBodySchema).min(1, 'items 不能为空').max(50)
})

export const completeSessionBodySchema = z
  .object({
    bookCode: z.string().trim().min(1, '缺少 bookCode').max(64),
    wordIds: z.array(z.string().trim().min(1)).min(1, 'wordIds 不能为空').max(200),
    sessionToken: z.string().min(1).optional(),
    sessionTokens: z.array(z.string().min(1)).max(50).optional()
  })
  .refine(value => Boolean(value.sessionToken) || Boolean(value.sessionTokens?.length), {
    message: 'sessionToken is required',
    path: ['sessionToken']
  })

export const studyDurationBodySchema = z.object({
  durationMs: z.number().int().min(0).max(2 * 60 * 60 * 1000)
})

export const vocabListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20)
})

export const wordScoresQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  search: z.string().trim().max(64).optional(),
  ids: z.string().trim().max(4000).optional()
})

export const randomCountQuerySchema = z.object({
  count: z.coerce.number().int().min(1).max(50).default(10)
})

export const globalMapQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(20_000).default(20_000)
})

export const dueCountQuerySchema = z.object({
  type: wordTypeSchema.optional()
})

export const weeklyReportQuerySchema = z.object({
  /** 那一周里的任意一天 */
  week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
})
export type WeeklyReportQuery = z.infer<typeof weeklyReportQuerySchema>

export type BookSessionQuery = z.infer<typeof bookSessionQuerySchema>
export type BookMapQuery = z.infer<typeof bookMapQuerySchema>
export type BookMapPageQuery = z.infer<typeof bookMapPageQuerySchema>
export type ScreeningQueueQuery = z.infer<typeof screeningQueueQuerySchema>
export type ScreeningAnswerBody = z.infer<typeof screeningAnswerBodySchema>
export type ScreeningAnswerBatchBody = z.infer<typeof screeningAnswerBatchBodySchema>
export type BookCodeParams = z.infer<typeof bookCodeParamsSchema>
export type BookPreferencesBody = z.infer<typeof bookPreferencesBodySchema>
export type BookUnitParams = z.infer<typeof bookUnitParamsSchema>
export type ReviewQuery = z.infer<typeof reviewQuerySchema>
export type HistoryQuery = z.infer<typeof historyQuerySchema>
export type PracticeBody = z.infer<typeof practiceBodySchema>
export type PracticeBatchBody = z.infer<typeof practiceBatchBodySchema>
export type CompleteSessionBody = z.infer<typeof completeSessionBodySchema>
export type VocabListQuery = z.infer<typeof vocabListQuerySchema>
export type WordScoresQuery = z.infer<typeof wordScoresQuerySchema>
export type RandomCountQuery = z.infer<typeof randomCountQuerySchema>
export type GlobalMapQuery = z.infer<typeof globalMapQuerySchema>
export type DueCountQuery = z.infer<typeof dueCountQuerySchema>
