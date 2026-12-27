import { z } from 'zod'
import { anyObject } from './common'

export const learnerSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  activeSubject: z.string().optional()
})

export const userSummarySchema = z
  .object({
    id: z.string(),
    username: z.string(),
    isAdmin: z.boolean().optional(),
    adminRole: z.string().nullable().optional(),
    hasOnboarded: z.boolean().optional(),
    plan: z.string().optional(),
    activeSubject: z.string().optional(),
    accountType: z.string().optional(),
    displayName: z.string().optional(),
    activeLearnerId: z.string().nullable().optional(),
    activeRole: z.string().optional(),
    learner: learnerSummarySchema.nullable().optional(),
    children: z.array(learnerSummarySchema).optional()
  })
  .passthrough()

export const tokenResponseSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  user: userSummarySchema
})

export const refreshResponseSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string()
})

export const reloginRequiredResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ reloginRequired: z.literal(true) })
})

export const sessionsResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(anyObject)
})

export const pushTokenRegistrationResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ id: z.string() })
})

export const pushTokenRemovalResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ removed: z.literal(true) })
})

export const twoFactorStatusResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    isAdmin: z.boolean(),
    enabled: z.boolean()
  })
})

export const twoFactorSetupResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    secret: z.string(),
    otpauth: z.string(),
    qrCodeDataUrl: z.string()
  })
})

export const twoFactorToggleResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ enabled: z.boolean() })
})

export const setActiveStudentResponseSchema = z.object({
  success: z.literal(true),
  learner: learnerSummarySchema,
  user: userSummarySchema
})

export const profileResponseSchema = z.object({
  success: z.literal(true),
  data: userSummarySchema
})

export const studentsResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(learnerSummarySchema)
})

export const studentMutationResponseSchema = z.object({
  success: z.literal(true),
  learner: learnerSummarySchema,
  user: userSummarySchema
})

export const userMutationResponseSchema = z.object({
  success: z.literal(true),
  user: userSummarySchema
})

export const wechatOAuthUrlResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    url: z.string(),
    mode: z.enum(['web', 'oa']).optional()
  })
})

export const wechatBindResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ bound: z.boolean() }).passthrough()
})

export const accountBindingsResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    phone: z.string().nullable(),
    phoneMasked: z.string().nullable(),
    isGuest: z.boolean(),
    wechat: z.object({
      bound: z.boolean(),
      unionIdBound: z.boolean(),
      miniProgramBound: z.boolean(),
      officialAccountBound: z.boolean(),
      websiteAppBound: z.boolean(),
      nickname: z.string().nullable(),
      avatarUrl: z.string().nullable(),
      profileUpdatedAt: z.string().nullable()
    })
  })
})

export const bindingConflictSummarySchema = z.object({
  displayName: z.string(),
  isGuest: z.boolean(),
  phoneMasked: z.string().nullable(),
  wechatBound: z.boolean(),
  learners: z.number(),
  paidOrders: z.number(),
  hasMembership: z.boolean(),
  zhidou: z.number(),
  createdAt: z.string()
})

export const bindingConflictSchema = z.object({
  field: z.enum(['phone', 'wechat']),
  token: z.string(),
  current: bindingConflictSummarySchema,
  other: bindingConflictSummarySchema
})

export const bindingResultResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    bound: z.literal(true),
    user: userSummarySchema
  })
})

export const bindingConflictResolveResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    kept: z.enum(['current', 'other']),
    user: userSummarySchema,
    merge: anyObject,
    accessToken: z.string().optional(),
    refreshToken: z.string().optional()
  })
})
