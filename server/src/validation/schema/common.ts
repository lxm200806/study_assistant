import { z } from 'zod'

/** 通用路径参数：/:id */
export const idParamsSchema = z.object({
  id: z.string().trim().min(1, '缺少 id').max(64)
})

export type IdParams = z.infer<typeof idParamsSchema>
