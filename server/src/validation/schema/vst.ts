import { z } from 'zod'

export const vstModeSchema = z.enum(['listening', 'reading'])
export const vstFlowSchema = z.enum(['normal', 'deep'])

export const startVstSessionBodySchema = z.object({
  mode: vstModeSchema,
  flow: vstFlowSchema,
  /** 从哪次普通测试接着做深度测试 */
  fromSessionId: z.string().trim().min(1).max(64).optional()
})

/** index 上限 239：估词汇量最多 80 题＋主题加测 120 题；留到 239 是为了升级前开始的会话（估词汇量最多 120 题）能做完。optionIndex -1 表示「不认识」。 */
export const vstAnswerBodySchema = z.object({
  index: z.coerce.number().int().min(0).max(239),
  optionIndex: z.coerce.number().int().min(-1).max(3)
})

export const vstSessionListQuerySchema = z.object({
  status: z.enum(['active', 'completed', 'abandoned']).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional()
})

export type StartVstSessionBody = z.infer<typeof startVstSessionBodySchema>
export type VstAnswerBody = z.infer<typeof vstAnswerBodySchema>
export type VstSessionListQuery = z.infer<typeof vstSessionListQuerySchema>
