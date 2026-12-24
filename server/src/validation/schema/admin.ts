import { z } from 'zod'
import { classCapacityPriceBodySchema, classVipCodePackagesBodySchema } from './class'

export const adminAuditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50)
})

export const adminAccountQuerySchema = z
  .object({
    accountId: z.string().trim().min(1).optional(),
    username: z.string().trim().min(1).max(64).optional()
  })
  .refine(value => Boolean(value.accountId || value.username), {
    message: 'accountId or username is required',
    path: ['accountId']
  })

export const adminGrantEntitlementBodySchema = z
  .object({
    accountId: z.string().trim().min(1).optional(),
    username: z.string().trim().min(1).max(64).optional(),
    permissionKeys: z.array(z.string().trim().min(1).max(128)).min(1).max(50),
    endsAt: z.string().datetime().optional(),
    limitValue: z.number().int().min(0).max(1_000_000).nullable().optional(),
    period: z.enum(['day', 'month', 'period', 'total']).nullable().optional()
  })
  .refine(value => Boolean(value.accountId || value.username), {
    message: 'accountId or username is required',
    path: ['accountId']
  })

export const adminRevokeEntitlementBodySchema = z
  .object({
    accountId: z.string().trim().min(1).optional(),
    username: z.string().trim().min(1).max(64).optional(),
    permissionKey: z.string().trim().min(1).max(128).optional(),
    sourceType: z.string().trim().min(1).max(32).optional(),
    sourceId: z.string().trim().min(1).max(128).optional()
  })
  .refine(value => Boolean(value.accountId || value.username), {
    message: 'accountId or username is required',
    path: ['accountId']
  })
  .refine(value => Boolean(value.permissionKey || value.sourceType || value.sourceId), {
    message: 'permissionKey or sourceType/sourceId is required',
    path: ['permissionKey']
  })

export const adminPlanPatchBodySchema = z
  .object({
    name: z.string().trim().min(1).max(64).optional(),
    description: z.string().trim().max(500).optional(),
    days: z.number().int().min(0).max(3650).optional(),
    priceCents: z.number().int().min(0).max(10_000_000).optional(),
    creditAmount: z.number().int().min(0).max(1_000_000).optional(),
    active: z.boolean().optional(),
    sortOrder: z.number().int().min(-10_000).max(10_000).optional()
  })
  .refine(value => Object.keys(value).length > 0, {
    message: 'at least one field is required'
  })

/** 管理员退款；amountCents 留空表示退订单剩余可退金额。 */
export const adminRefundOrderBodySchema = z.object({
  amountCents: z.number().int().min(1).max(100_000_000).optional(),
  reason: z.string().trim().max(200).optional()
})

export const adminUserQuerySchema = z.object({
  q: z.string().trim().max(64).optional().default('')
})

export const adminUserPatchBodySchema = z
  .object({
    displayName: z.string().trim().min(1, '请填写显示名').max(32, '显示名过长').optional(),
    classOwnerEnabled: z.boolean().optional(),
    /// null 表示恢复使用全局默认可创建班级数
    classGroupQuota: z.number().int().min(0).max(1000).nullable().optional()
  })
  .refine(
    value =>
      value.displayName !== undefined ||
      value.classOwnerEnabled !== undefined ||
      value.classGroupQuota !== undefined,
    {
      message: 'displayName, classOwnerEnabled or classGroupQuota is required',
      path: ['displayName']
    }
  )

export const adminClassCapacityCodeCreateBodySchema = z.object({
  groupId: z.string().trim().min(1, '请选择班级').max(64),
  members: z.number().int().min(1).max(100_000)
})

export const adminSettingsPutBodySchema = z
  .object({
    classDailyZhidou: z.number().int().min(0).max(100_000).optional(),
    classDefaultCapacity: z.number().int().min(0).max(1_000_000).optional(),
    classDefaultGroupQuota: z.number().int().min(0).max(100).optional(),
    classCapacityPrices: z.array(classCapacityPriceBodySchema).min(1).max(20).optional(),
    classVipCodePackages: classVipCodePackagesBodySchema.optional()
  })
  .refine(
    value =>
      value.classDailyZhidou !== undefined ||
      value.classDefaultCapacity !== undefined ||
      value.classDefaultGroupQuota !== undefined ||
      value.classCapacityPrices !== undefined ||
      value.classVipCodePackages !== undefined,
    { message: 'at least one setting is required', path: ['classDailyZhidou'] }
  )

export const adminClassPatchBodySchema = z
  .object({
    capacity: z.number().int().min(0).max(1_000_000).optional(),
    vipMonthQuota: z.number().int().min(0).max(1_000_000).optional(),
    vipYearQuota: z.number().int().min(0).max(1_000_000).optional()
  })
  .refine(
    value =>
      value.capacity !== undefined ||
      value.vipMonthQuota !== undefined ||
      value.vipYearQuota !== undefined,
    { message: 'no class field to update', path: ['capacity'] }
  )

export const adminZhidouAdjustBodySchema = z.object({
  amount: z.number().int().min(1, '数量必须是正整数').max(100_000),
  reason: z.enum(['gift', 'consume', 'deduct']),
  note: z.string().trim().max(200).optional().default('')
})

export const adminGrantCreditsBodySchema = z
  .object({
    accountId: z.string().trim().min(1).optional(),
    username: z.string().trim().min(1).max(64).optional(),
    amount: z.number().int().min(1).max(1_000_000),
    reason: z.string().trim().max(100).optional()
  })
  .refine(value => Boolean(value.accountId || value.username), {
    message: 'accountId or username is required',
    path: ['accountId']
  })

export const adminMissingWordsQuerySchema = z.object({
  bookCode: z.string().trim().min(1).max(64).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  issueType: z.enum(['missing_cn', 'parse_error']).optional()
})

export type AdminAuditQuery = z.infer<typeof adminAuditQuerySchema>
export type AdminAccountQuery = z.infer<typeof adminAccountQuerySchema>
export type AdminGrantEntitlementBody = z.infer<typeof adminGrantEntitlementBodySchema>
export type AdminRevokeEntitlementBody = z.infer<typeof adminRevokeEntitlementBodySchema>
export type AdminPlanPatchBody = z.infer<typeof adminPlanPatchBodySchema>
export type AdminRefundOrderBody = z.infer<typeof adminRefundOrderBodySchema>
export type AdminUserQuery = z.infer<typeof adminUserQuerySchema>
export type AdminUserPatchBody = z.infer<typeof adminUserPatchBodySchema>
export type AdminClassCapacityCodeCreateBody = z.infer<typeof adminClassCapacityCodeCreateBodySchema>
export type AdminSettingsPutBody = z.infer<typeof adminSettingsPutBodySchema>
export type AdminClassPatchBody = z.infer<typeof adminClassPatchBodySchema>
export type AdminZhidouAdjustBody = z.infer<typeof adminZhidouAdjustBodySchema>
export type AdminGrantCreditsBody = z.infer<typeof adminGrantCreditsBodySchema>
export type AdminMissingWordsQuery = z.infer<typeof adminMissingWordsQuerySchema>
