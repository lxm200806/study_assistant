import { z } from 'zod'
import { anyObject } from './common'

/** VST 题目客户端视图（作答中剥 correctOption/meaningZh，完成后报告才带 meaningZh）。 */
export const vstQuestionViewSchema = z
  .object({
    index: z.number(),
    band: z.number(),
    word: z.string(),
    wordId: z.string(),
    meaningZh: z.string().optional(),
    options: z.array(z.string()),
    audio: z.string().nullable(),
    /** 主题加测题的主题 id */
    theme: z.string().optional()
  })
  .passthrough()

export const vstBandStatSchema = z
  .object({
    band: z.number(),
    size: z.number(),
    asked: z.number(),
    correct: z.number(),
    acc: z.number(),
    contribution: z.number(),
    /** 难度名次范围；旧版记录没有。 */
    from: z.number().optional(),
    to: z.number().optional()
  })
  .passthrough()

export const vstGroupStatSchema = z.object({
  id: z.string(),
  label: z.string(),
  size: z.number(),
  known: z.number(),
  low: z.number(),
  high: z.number(),
  asked: z.number(),
  correct: z.number(),
  trend: z.enum(['strong', 'even', 'weak'])
})

export const vstDeepReportSchema = z.object({
  stages: z.array(vstGroupStatSchema),
  lists: z.array(vstGroupStatSchema),
  themes: z.array(vstGroupStatSchema),
  nextBook: z.object({ code: z.string(), label: z.string() }).nullable()
})

export const vstRadarSchema = z
  .object({
    score: z.number(),
    low: z.number().optional(),
    high: z.number().optional(),
    bands: z.array(vstBandStatSchema),
    deep: vstDeepReportSchema.optional()
  })
  .passthrough()

export const vstSessionDataSchema = z
  .object({
    id: z.string(),
    learnerId: z.string(),
    mode: z.string(),
    flow: z.string(),
    status: z.string(),
    total: z.number(),
    currentBand: z.number(),
    answeredCount: z.number(),
    questions: z.array(vstQuestionViewSchema),
    answers: z.array(anyObject),
    score: z.number(),
    radar: vstRadarSchema,
    currentQuestionIndex: z.number().nullable(),
    finishedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string()
  })
  .passthrough()

export const vstSessionResponseSchema = z.object({
  success: z.literal(true),
  data: vstSessionDataSchema
})

export const vstActiveSessionResponseSchema = z.object({
  success: z.literal(true),
  data: vstSessionDataSchema.nullable()
})

export const vstSessionSummarySchema = z
  .object({
    id: z.string(),
    mode: z.string(),
    flow: z.string(),
    status: z.string(),
    total: z.number(),
    answeredCount: z.number(),
    correctCount: z.number(),
    score: z.number(),
    createdAt: z.string(),
    finishedAt: z.string().nullable()
  })
  .passthrough()

export const vstSessionListResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    total: z.number(),
    items: z.array(vstSessionSummarySchema)
  })
})

export const vstAnswerDataSchema = z
  .object({
    index: z.number(),
    word: z.string(),
    band: z.number(),
    isCorrect: z.boolean(),
    optionIndex: z.number(),
    correctOption: z.number(),
    correctMeaning: z.string(),
    answeredCount: z.number(),
    total: z.number(),
    currentBand: z.number(),
    finished: z.boolean(),
    nextQuestion: vstQuestionViewSchema.nullable(),
    score: z.number().nullable(),
    radar: vstRadarSchema.nullable()
  })
  .passthrough()

export const vstAnswerResponseSchema = z.object({
  success: z.literal(true),
  data: vstAnswerDataSchema
})
