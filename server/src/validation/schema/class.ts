import { z } from 'zod'

export const createClassGroupBodySchema = z.object({
  name: z.string().trim().min(1, '请填写班级名称').max(30, '班级名称过长')
})

export const classJoinBodySchema = z.object({
  inviteCode: z.string().trim().min(1, '请输入邀请码').max(32)
})

export const classLeaveBodySchema = z.object({
  groupId: z.string().trim().min(1, '缺少班级 ID').max(64)
})

export const classGroupParamsSchema = z.object({
  id: z.string().trim().min(1, '缺少班级 ID').max(64)
})

export const classGroupMemberParamsSchema = z.object({
  id: z.string().trim().min(1, '缺少班级 ID').max(64),
  memberId: z.string().trim().min(1, '缺少成员 ID').max(64)
})

export const classVipCodeCreateBodySchema = z.object({
  memberId: z.string().trim().min(1, '缺少成员 ID').max(64),
  type: z.enum(['month', 'year'])
})

export const classVipCodeRedeemBodySchema = z.object({
  code: z.string().trim().min(1, '请输入激活码').max(64)
})

export const classCapacityCodeRedeemBodySchema = z.object({
  groupId: z.string().trim().min(1, '缺少班级 ID').max(64),
  code: z.string().trim().min(1, '请输入扩容码').max(64)
})

export const classCapacityPriceBodySchema = z.object({
  members: z.number().int().min(1).max(100_000),
  priceCents: z.number().int().min(1, '价格必须大于 0').max(10_000_000)
})

export const classVipCodePackageBodySchema = z.object({
  quantity: z.number().int().min(2, '团购包至少 2 人').max(1000),
  priceCents: z.number().int().min(1, '价格必须大于 0').max(10_000_000)
})

export const classVipCodePackagesBodySchema = z.object({
  month: z.array(classVipCodePackageBodySchema).min(1, '至少一个团购包').max(20),
  year: z.array(classVipCodePackageBodySchema).min(1, '至少一个团购包').max(20)
})

export type CreateClassGroupBody = z.infer<typeof createClassGroupBodySchema>
export type ClassJoinBody = z.infer<typeof classJoinBodySchema>
export type ClassLeaveBody = z.infer<typeof classLeaveBodySchema>
export type ClassGroupParams = z.infer<typeof classGroupParamsSchema>
export type ClassGroupMemberParams = z.infer<typeof classGroupMemberParamsSchema>
export type ClassVipCodeCreateBody = z.infer<typeof classVipCodeCreateBodySchema>
export type ClassVipCodeRedeemBody = z.infer<typeof classVipCodeRedeemBodySchema>
export type ClassCapacityCodeRedeemBody = z.infer<typeof classCapacityCodeRedeemBodySchema>
