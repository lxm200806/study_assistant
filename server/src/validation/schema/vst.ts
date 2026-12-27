import { z } from 'zod'

export const vstModeSchema = z.enum(['listening', 'reading'])
export const vstFlowSchema = z.enum(['classic', 'cat'])

export const startVstSessionBodySchema = z.object({
  mode: vstModeSchema,
  flow: vstFlowSchema
})

/** index 上限 39＝经典 40 题最后一题；CAT ≤30 题自然被服务层顺序校验挡住。 */
export const vstAnswerBodySchema = z.object({
  index: z.coerce.number().int().min(0).max(39),
  optionIndex: z.coerce.number().int().min(0).max(3)
})

export const vstSessionListQuerySchema = z.object({
  status: z.enum(['active', 'completed', 'abandoned']).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional()
})

export type StartVstSessionBody = z.infer<typeof startVstSessionBodySchema>
export type VstAnswerBody = z.infer<typeof vstAnswerBodySchema>
export type VstSessionListQuery = z.infer<typeof vstSessionListQuerySchema>
