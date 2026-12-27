import { z } from 'zod'

export const credentialsBodySchema = z.object({
  username: z.string().trim().min(1, '用户名不能为空').max(64, '用户名过长'),
  password: z.string().min(1, '密码不能为空').max(200, '密码过长'),
  code: z.string().regex(/^\d{6}$/, '两步验证码应为 6 位数字').optional()
})

export const twoFactorCodeBodySchema = z.object({
  code: z.string().regex(/^\d{6}$/, '两步验证码应为 6 位数字')
})

export const disableTwoFactorBodySchema = z.object({
  password: z.string().min(1, '请输入密码').max(200)
})

const mainlandPhoneSchema = z.string().trim().regex(/^1[3-9]\d{9}$/, '请输入正确的手机号')

export const smsSendBodySchema = z.object({
  phone: mainlandPhoneSchema
})

export const usernameCheckBodySchema = z.object({
  username: z.string().trim().min(1, '请输入用户名').max(64, '用户名过长')
})

export const wechatCodeBodySchema = z.object({
  code: z.string().trim().min(1, '缺少微信 code').max(128)
})

export const guestPhoneBodySchema = z.object({
  phone: mainlandPhoneSchema,
  code: z.string().regex(/^\d{6}$/, '请输入 6 位验证码')
})

export const phoneCodeBodySchema = z.object({
  phone: mainlandPhoneSchema
})

export const phoneLoginBodySchema = z.object({
  phone: mainlandPhoneSchema,
  code: z.string().regex(/^\d{6}$/, '请输入 6 位验证码')
})

export const wechatPhoneBindBodySchema = z.object({
  code: z.string().trim().min(1, '缺少手机号授权凭证').max(512)
})

export const bindingConflictResolveBodySchema = z.object({
  token: z.string().trim().min(8, '缺少冲突凭证').max(128),
  action: z.enum(['keep_current', 'keep_other'])
})

export const registerBodySchema = z
  .object({
    username: z.string().trim().min(1, '用户名不能为空').max(64, '用户名过长'),
    password: z.string().min(8, '密码至少 8 位').max(200, '密码过长'),
    // 短信验证码暂未申请通过：phone/code 可不传；传了 phone 才需要校验验证码。
    phone: mainlandPhoneSchema.optional(),
    code: z.string().regex(/^\d{6}$/, '请输入 6 位验证码').optional()
  })
  .refine(value => value.phone == null || value.code != null, {
    message: '请输入 6 位验证码',
    path: ['code']
  })

export const changePasswordBodySchema = z.object({
  currentPassword: z.string().min(1, '请输入当前密码').max(200, '密码过长'),
  newPassword: z.string().min(8, '新密码至少 8 位').max(200, '密码过长')
})

export const refreshBodySchema = z.object({
  refreshToken: z.string().min(1, '缺少 refreshToken')
})

export const deleteAccountBodySchema = z.object({
  password: z.string().min(1, '请输入密码').max(200)
})

export const registerPushTokenBodySchema = z.object({
  token: z.string().trim().min(1, '推送 token 不能为空').max(512),
  platform: z.string().trim().max(32).optional(),
  provider: z.string().trim().max(32).optional()
})

export const setActiveStudentBodySchema = z
  .object({
    studentId: z.string().trim().min(1).optional(),
    id: z.string().trim().min(1).optional()
  })
  .refine(value => Boolean(value.studentId || value.id), {
    message: 'studentId is required',
    path: ['studentId']
  })

export const studentNameBodySchema = z.object({
  name: z.string().trim().min(1, '请填写学习者昵称').max(20, '昵称过长')
})

export const updateProfileBodySchema = z.object({
  displayName: z.string().trim().min(1, '请填写昵称').max(20, '昵称过长')
})

export const onboardBodySchema = z.object({
  subject: z.enum(['english', 'chinese']).optional()
})

export const subjectBodySchema = z.object({
  subject: z.enum(['english', 'chinese'])
})

export const roleBodySchema = z.object({
  role: z.enum(['parent', 'student']),
  studentId: z.string().trim().min(1).optional(),
  id: z.string().trim().min(1).optional()
})

export type CredentialsBody = z.infer<typeof credentialsBodySchema>
export type RegisterBody = z.infer<typeof registerBodySchema>
export type PhoneCodeBody = z.infer<typeof phoneCodeBodySchema>
export type PhoneLoginBody = z.infer<typeof phoneLoginBodySchema>
export type WechatPhoneBindBody = z.infer<typeof wechatPhoneBindBodySchema>
export type BindingConflictResolveBody = z.infer<typeof bindingConflictResolveBodySchema>
export type ChangePasswordBody = z.infer<typeof changePasswordBodySchema>
export type TwoFactorCodeBody = z.infer<typeof twoFactorCodeBodySchema>
export type DisableTwoFactorBody = z.infer<typeof disableTwoFactorBodySchema>
export type RegisterPushTokenBody = z.infer<typeof registerPushTokenBodySchema>
export type DeleteAccountBody = z.infer<typeof deleteAccountBodySchema>
export type RefreshBody = z.infer<typeof refreshBodySchema>
export type SetActiveStudentBody = z.infer<typeof setActiveStudentBodySchema>
export type StudentNameBody = z.infer<typeof studentNameBodySchema>
export type UpdateProfileBody = z.infer<typeof updateProfileBodySchema>
export type OnboardBody = z.infer<typeof onboardBodySchema>
export type SubjectBody = z.infer<typeof subjectBodySchema>
export type RoleBody = z.infer<typeof roleBodySchema>

export const wechatLoginUrlQuerySchema = z.object({
  mode: z.enum(['web', 'oa']).optional()
})

export const wechatTicketBodySchema = z.object({
  ticket: z.string().trim().min(1, '缺少登录凭证').max(256)
})

export const wechatBindQuerySchema = z.object({
  redirect: z.string().trim().max(300).optional(),
  mode: z.enum(['web', 'oa']).optional()
})

export type WechatLoginUrlQuery = z.infer<typeof wechatLoginUrlQuerySchema>
export type WechatTicketBody = z.infer<typeof wechatTicketBodySchema>
export type WechatBindQuery = z.infer<typeof wechatBindQuerySchema>
