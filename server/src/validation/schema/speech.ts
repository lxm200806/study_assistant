import { z } from 'zod'

export const asrStartBodySchema = z.object({
  encoding: z.enum(['lame', 'raw']).optional()
})

export const asrChunkBodySchema = z.object({
  sessionId: z.string().min(1),
  audioBase64: z.string().min(1).max(20_000_000),
  isLast: z.boolean().optional()
})

export const asrEndBodySchema = z.object({
  sessionId: z.string().min(1)
})

export const transcribeBodySchema = z.object({
  audioBase64: z.string().min(1).max(20_000_000),
  mimeType: z.string().trim().max(100).optional()
})

export const assessBodySchema = z.object({
  referenceText: z.string().trim().min(1).max(5_000),
  audioBase64: z.string().min(1).max(20_000_000),
  mimeType: z.string().trim().max(100).optional()
})

export const ttsQuerySchema = z.object({
  word: z.string().trim().min(1, '缺少 word').max(200),
  accent: z.enum(['us', 'uk']).optional(),
  gender: z.enum(['female', 'male']).optional()
})

export type AsrStartBody = z.infer<typeof asrStartBodySchema>
export type AsrChunkBody = z.infer<typeof asrChunkBodySchema>
export type AsrEndBody = z.infer<typeof asrEndBodySchema>
export type TranscribeBody = z.infer<typeof transcribeBodySchema>
export type AssessBody = z.infer<typeof assessBodySchema>
export type TtsQuery = z.infer<typeof ttsQuerySchema>
