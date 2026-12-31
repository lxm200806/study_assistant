import { z } from 'zod'
import { classCapacityPriceBodySchema, classVipCodePackagesBodySchema } from './class'

const dateKeySchema = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD')

export const adminAuditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  q: z.string().trim().max(100).optional().default(''),
  action: z.string().trim().max(80).optional(),
  actorId: z.string().trim().max(64).optional(),
  target: z.string().trim().max(120).optional(),
  from: dateKeySchema.optional(),
  to: dateKeySchema.optional()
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

/** 管理员退款：必须再次输入管理员密码（开启 2FA 时还需验证码）；amountCents 留空表示退剩余可退金额。 */
export const adminRefundOrderBodySchema = z.object({
  password: z.string().min(1, '请输入管理员密码').max(200, '密码过长'),
  code: z.string().regex(/^\d{6}$/, '两步验证码应为 6 位数字').optional(),
  amountCents: z.number().int().min(1).max(100_000_000).optional(),
  reason: z.string().trim().max(200).optional()
})

export const adminFinanceQuerySchema = z.object({
  from: dateKeySchema.optional(),
  to: dateKeySchema.optional()
})

export const adminDashboardQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).optional().default(7)
})

export const adminExportRevenueQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(366).optional().default(30)
})

export const adminWechatBillBodySchema = z.object({
  filename: z.string().trim().max(200).optional().default(''),
  kind: z.enum(['auto', 'transactions', 'refunds']).optional().default('auto'),
  content: z.string().min(1, '账单文件不能为空').max(5_000_000, '账单文件过大')
})

export const adminUserSessionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50)
})

export const adminSubscriptionQuerySchema = z.object({
  q: z.string().trim().max(64).optional().default(''),
  status: z.enum(['active', 'expired', 'canceled', 'all']).optional().default('active'),
  expiringDays: z.coerce.number().int().min(1).max(365).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
})

export const adminFeedbackQuerySchema = z.object({
  q: z.string().trim().max(100).optional().default(''),
  status: z.enum(['open', 'processing', 'resolved', 'closed', 'all']).optional().default('all'),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
})

export const adminFeedbackPatchBodySchema = z
  .object({
    status: z.enum(['open', 'processing', 'resolved', 'closed']).optional(),
    adminNote: z.string().trim().max(1000, '备注过长').optional()
  })
  .refine(value => value.status !== undefined || value.adminNote !== undefined, {
    message: 'status or adminNote is required',
    path: ['status']
  })

export const adminMergeBodySchema = z.object({
  sourceUserId: z.string().trim().min(1).max(64),
  targetUserId: z.string().trim().min(1).max(64),
  password: z.string().min(1, '请输入管理员密码').max(200, '密码过长'),
  code: z.string().regex(/^\d{6}$/, '两步验证码应为 6 位数字').optional()
})

export const adminUserQuerySchema = z.object({
  q: z.string().trim().max(64).optional().default('')
})

export const adminUserListQuerySchema = z.object({
  q: z.string().trim().max(64).optional().default(''),
  sort: z.enum(['recent_login', 'recent_register', 'recent_payment']).optional().default('recent_login'),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
})

export const adminOrderListQuerySchema = z.object({
  q: z.string().trim().max(64).optional().default(''),
  status: z.enum(['pending', 'paid', 'closed']).optional(),
  sort: z
    .enum(['recent_created', 'recent_paid', 'amount_desc'])
    .optional()
    .default('recent_created'),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
})

export const adminUserPatchBodySchema = z
  .object({
    displayName: z.string().trim().min(1, '请填写显示名').max(32, '显示名过长').optional(),
    classOwnerEnabled: z.boolean().optional(),
    /// null 表示恢复使用全局默认可创建班级数
    classGroupQuota: z.number().int().min(0).max(1000).nullable().optional(),
    disabled: z.boolean().optional(),
    disabledReason: z.string().trim().max(200, '禁用原因过长').optional(),
    phone: z
      .string()
      .trim()
      .regex(/^1[3-9]\d{9}$/, '请输入正确的手机号')
      .nullable()
      .optional(),
    adminNote: z.string().trim().max(1000, '备注过长').optional(),
    tags: z.string().trim().max(200, '标签过长').optional(),
    adminRole: z.enum(['super_admin', 'ops', 'support', 'finance']).nullable().optional()
  })
  .refine(
    value =>
      value.displayName !== undefined ||
      value.classOwnerEnabled !== undefined ||
      value.classGroupQuota !== undefined ||
      value.disabled !== undefined ||
      value.disabledReason !== undefined ||
      value.phone !== undefined ||
      value.adminNote !== undefined ||
      value.tags !== undefined ||
      value.adminRole !== undefined,
    {
      message: 'at least one user field is required',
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
    englishDailyNewWordTarget: z.number().int().min(0).max(200).optional(),
    classCapacityPrices: z.array(classCapacityPriceBodySchema).min(1).max(20).optional(),
    classVipCodePackages: classVipCodePackagesBodySchema.optional(),
    announcement: z.string().trim().max(500, '公告过长').optional(),
    featureFlags: z
      .record(z.boolean())
      .refine(value => Object.keys(value).length <= 30, { message: '功能开关最多 30 个' })
      .optional()
  })
  .refine(
    value =>
      value.classDailyZhidou !== undefined ||
      value.classDefaultCapacity !== undefined ||
      value.classDefaultGroupQuota !== undefined ||
      value.englishDailyNewWordTarget !== undefined ||
      value.classCapacityPrices !== undefined ||
      value.classVipCodePackages !== undefined ||
      value.announcement !== undefined ||
      value.featureFlags !== undefined,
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

export const adminWechatOaConversationQuerySchema = z.object({
  q: z.string().trim().max(100).optional().default(''),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20)
})

const wechatOaOpenIdSchema = z
  .string()
  .trim()
  .min(8, 'openid 不正确')
  .max(64, 'openid 不正确')
  .regex(/^[A-Za-z0-9_-]+$/, 'openid 不正确')

export const adminWechatOaMessagesQuerySchema = z.object({
  openid: wechatOaOpenIdSchema,
  limit: z.coerce.number().int().min(1).max(200).default(100)
})

export const adminWechatOaReplyBodySchema = z.object({
  openid: wechatOaOpenIdSchema,
  content: z.string().trim().min(1, '请输入回复内容').max(1000, '回复内容不能超过 1000 字')
})

export type AdminAuditQuery = z.infer<typeof adminAuditQuerySchema>
export type AdminFinanceQuery = z.infer<typeof adminFinanceQuerySchema>
export type AdminDashboardQuery = z.infer<typeof adminDashboardQuerySchema>
export type AdminExportRevenueQuery = z.infer<typeof adminExportRevenueQuerySchema>
export type AdminWechatBillBody = z.infer<typeof adminWechatBillBodySchema>
export type AdminUserSessionsQuery = z.infer<typeof adminUserSessionsQuerySchema>
export type AdminSubscriptionQuery = z.infer<typeof adminSubscriptionQuerySchema>
export type AdminFeedbackQuery = z.infer<typeof adminFeedbackQuerySchema>
export type AdminFeedbackPatchBody = z.infer<typeof adminFeedbackPatchBodySchema>
export type AdminMergeBody = z.infer<typeof adminMergeBodySchema>
export type AdminAccountQuery = z.infer<typeof adminAccountQuerySchema>
export type AdminGrantEntitlementBody = z.infer<typeof adminGrantEntitlementBodySchema>
export type AdminRevokeEntitlementBody = z.infer<typeof adminRevokeEntitlementBodySchema>
export type AdminPlanPatchBody = z.infer<typeof adminPlanPatchBodySchema>
export type AdminRefundOrderBody = z.infer<typeof adminRefundOrderBodySchema>
export type AdminUserQuery = z.infer<typeof adminUserQuerySchema>
export type AdminUserListQuery = z.infer<typeof adminUserListQuerySchema>
export type AdminOrderListQuery = z.infer<typeof adminOrderListQuerySchema>
export type AdminUserPatchBody = z.infer<typeof adminUserPatchBodySchema>
export type AdminClassCapacityCodeCreateBody = z.infer<typeof adminClassCapacityCodeCreateBodySchema>
export type AdminSettingsPutBody = z.infer<typeof adminSettingsPutBodySchema>
export type AdminClassPatchBody = z.infer<typeof adminClassPatchBodySchema>
export type AdminZhidouAdjustBody = z.infer<typeof adminZhidouAdjustBodySchema>
export type AdminGrantCreditsBody = z.infer<typeof adminGrantCreditsBodySchema>
export type AdminMissingWordsQuery = z.infer<typeof adminMissingWordsQuerySchema>
export type AdminWechatOaConversationQuery = z.infer<typeof adminWechatOaConversationQuerySchema>
export type AdminWechatOaMessagesQuery = z.infer<typeof adminWechatOaMessagesQuerySchema>
export type AdminWechatOaReplyBody = z.infer<typeof adminWechatOaReplyBodySchema>
