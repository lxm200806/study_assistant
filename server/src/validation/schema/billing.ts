import { z } from 'zod'

export const createPaymentOrderBodySchema = z.object({
  planCode: z.string().trim().min(1, '请选择套餐').max(64),
  /** 班级扩容/激活码额度套餐必填：目标班级群 id */
  groupId: z.string().trim().min(1).max(64).optional(),
  /** 班级 VIP 激活码额度套餐购买数量（默认 1） */
  quantity: z.number().int().min(1).max(1000).optional()
})

export const payOrderBodySchema = z.object({
  provider: z.string().trim().max(32).optional()
})

export const wechatPayBodySchema = z.object({
  channel: z.enum(['native', 'h5', 'jsapi', 'miniprogram'])
})

export const paymentOrderParamsSchema = z.object({
  id: z.string().trim().min(1).max(128)
})

export const planCodeParamsSchema = z.object({
  code: z.string().trim().min(1).max(64)
})

export type CreatePaymentOrderBody = z.infer<typeof createPaymentOrderBodySchema>
export type PayOrderBody = z.infer<typeof payOrderBodySchema>
export type WechatPayBody = z.infer<typeof wechatPayBodySchema>
export type PaymentOrderParams = z.infer<typeof paymentOrderParamsSchema>
export type PlanCodeParams = z.infer<typeof planCodeParamsSchema>
