import { z } from 'zod'
import { anyObject } from './common'

export const planPermissionSchema = z.object({
  planCode: z.string().optional(),
  permissionKey: z.string(),
  limitValue: z.number().int().nullable().optional(),
  period: z.string().nullable().optional()
})

export const membershipPlanSchema = z.object({
  code: z.string(),
  name: z.string(),
  kind: z.string(),
  subject: z.string(),
  groupKey: z.string().nullable().optional(),
  description: z.string().optional(),
  days: z.number().int(),
  priceCents: z.number().int(),
  creditAmount: z.number().int().optional(),
  active: z.boolean(),
  sortOrder: z.number().int().optional(),
  createdAt: z.string(),
  permissions: z.array(planPermissionSchema).optional()
})

export const paymentOrderSchema = z.object({
  id: z.string(),
  userId: z.string(),
  planCode: z.string(),
  amountCents: z.number().int(),
  status: z.enum(['pending', 'paid', 'closed']),
  provider: z.string(),
  providerOrderId: z.string().nullable(),
  outTradeNo: z.string().nullable().optional(),
  channel: z.string().nullable().optional(),
  payAppId: z.string().nullable().optional(),
  prepayId: z.string().nullable().optional(),
  codeUrl: z.string().nullable().optional(),
  h5Url: z.string().nullable().optional(),
  payExpiresAt: z.string().nullable().optional(),
  closedAt: z.string().nullable().optional(),
  refundedCents: z.number().int().optional(),
  planSnapshot: anyObject.nullable().optional(),
  createdAt: z.string(),
  paidAt: z.string().nullable()
})

export const wechatJsapiPayParamsSchema = z.object({
  appId: z.string(),
  timeStamp: z.string(),
  nonceStr: z.string(),
  package: z.string(),
  signType: z.literal('RSA'),
  paySign: z.string()
})

export const wechatPaymentDataSchema = z.object({
  channel: z.enum(['native', 'h5', 'jsapi', 'miniprogram']),
  appid: z.string(),
  prepayId: z.string(),
  codeUrl: z.string().optional(),
  h5Url: z.string().optional(),
  qrCodeDataUrl: z.string().optional(),
  jsapi: wechatJsapiPayParamsSchema.optional()
})

export const wechatPaymentResponseSchema = z.object({
  success: z.literal(true),
  data: wechatPaymentDataSchema
})

export const entitlementPermissionSchema = z.object({
  key: z.string(),
  kind: z.string(),
  unit: z.string().nullable(),
  limitValue: z.number().int().nullable(),
  period: z.string().nullable(),
  active: z.boolean(),
  expiresAt: z.string().nullable(),
  used: z.number().int(),
  remaining: z.number().int().nullable(),
  sources: z.array(z.string())
})

export const entitlementSubscriptionSchema = z.object({
  id: z.string(),
  planCode: z.string(),
  planName: z.string(),
  subject: z.string(),
  kind: z.string(),
  endsAt: z.string(),
  autoRenew: z.boolean()
})

export const entitlementsResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    accountId: z.string(),
    isAdmin: z.boolean(),
    permissions: z.record(z.string(), entitlementPermissionSchema),
    subscriptions: z.array(entitlementSubscriptionSchema),
    credits: z.object({ balance: z.number().int() }),
    legacyPlan: z.object({
      plan: z.string(),
      expiresAt: z.string().nullable()
    })
  })
})

export const billingPlansResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(membershipPlanSchema)
})

export const billingOrderResponseSchema = z.object({
  success: z.literal(true),
  data: paymentOrderSchema
})

export const billingOrdersResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(paymentOrderSchema)
})
