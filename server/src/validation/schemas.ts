import { z } from 'zod'

export const wordTypeSchema = z.enum(['listening', 'speaking', 'reading', 'writing'])
export const sessionModeSchema = z.enum(['coverage', 'smart', 'weak', 'review', 'unit'])
export const typingModeSchema = z.enum(['follow', 'dictation', 'self', 'recall'])
export const typingSourceSchema = z.enum(['smart', 'wrong', 'favorite', 'random'])

export const credentialsBodySchema = z.object({
  username: z.string().trim().min(1, '用户名不能为空').max(64, '用户名过长'),
  password: z.string().min(1, '密码不能为空').max(200, '密码过长'),
  code: z.string().regex(/^\d{6}$/, '两步验证码应为 6 位数字').optional()
})

export const twoFactorCodeBodySchema = z.object({
  code: z.string().regex(/^\d{6}$/, '两步验证码应为 6 位数字')
})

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
  channel: z.enum(['native', 'h5'])
})

export const paymentOrderParamsSchema = z.object({
  id: z.string().trim().min(1).max(128)
})

export const registerPushTokenBodySchema = z.object({
  token: z.string().trim().min(1, '推送 token 不能为空').max(512),
  platform: z.string().trim().max(32).optional(),
  provider: z.string().trim().max(32).optional()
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

export const planCodeParamsSchema = z.object({
  code: z.string().trim().min(1).max(64)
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

export const adminClassCapacityCodeCreateBodySchema = z.object({
  groupId: z.string().trim().min(1, '请选择班级').max(64),
  members: z.number().int().min(1).max(100_000)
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

export const setActiveStudentBodySchema = z
  .object({
    studentId: z.string().trim().min(1).optional(),
    id: z.string().trim().min(1).optional()
  })
  .refine(value => Boolean(value.studentId || value.id), {
    message: 'studentId is required',
    path: ['studentId']
  })

export const bookSessionQuerySchema = z.object({
  count: z.coerce.number().int().min(1).max(10_000).default(10),
  mode: sessionModeSchema.default('coverage'),
  type: wordTypeSchema.optional(),
  topic: z.string().trim().max(80).optional(),
  unit: z.string().trim().max(80).optional(),
  exclude: z.string().max(200_000).optional()
})

export const bookMapQuerySchema = z.object({
  type: wordTypeSchema.optional()
})

export const bookMapPageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  filter: z.enum(['all', 'new', 'learning', 'mastered']).default('all'),
  q: z.string().trim().max(64).optional()
})

export const screeningSkillSchema = z.enum(['reading', 'typing'])

export const screeningQueueQuerySchema = z.object({
  bookCode: z.string().trim().min(1).max(64),
  skill: screeningSkillSchema.default('reading'),
  count: z.coerce.number().int().min(1).max(100).default(20)
})

export const screeningAnswerBodySchema = z.object({
  bookCode: z.string().trim().min(1).max(64),
  wordId: z.string().min(1),
  skill: screeningSkillSchema,
  firstTryCorrect: z.boolean(),
  eventuallyCorrect: z.boolean().optional()
})

export const typingQueueQuerySchema = z.object({
  source: typingSourceSchema.default('smart'),
  mode: typingModeSchema.default('follow'),
  count: z.coerce.number().int().min(1).max(50).default(20),
  bookCode: z.string().trim().min(1).max(64).optional(),
  includeMastered: z.enum(['0', '1', 'true', 'false']).optional(),
  allBooks: z.enum(['0', '1', 'true', 'false']).optional()
})

export const chineseTodayQuerySchema = z.object({
  mode: z.string().trim().max(20).optional(),
  extraMinutes: z.coerce.number().int().min(0).max(600).default(0),
  reciteOffset: z.coerce.number().int().min(0).max(10_000).default(0)
})

export const bookCodeParamsSchema = z.object({
  code: z.string().trim().min(1, '缺少词书编码').max(64)
})

export const bookPreferencesBodySchema = z
  .object({
    activeBookCode: z.string().trim().min(1, '缺少词书编码').max(64).optional(),
    unitBookCode: z.string().trim().max(64).optional()
  })
  .refine(value => value.activeBookCode !== undefined || value.unitBookCode !== undefined, {
    message: 'activeBookCode or unitBookCode is required',
    path: ['activeBookCode']
  })

export const bookUnitParamsSchema = z.object({
  code: z.string().trim().min(1, '缺少词书编码').max(64),
  unitId: z.string().trim().min(1, '缺少单元 ID').max(120)
})

export const reviewQuerySchema = z.object({
  type: wordTypeSchema.optional(),
  bookCode: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50)
})

export const historyQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
})

export const practiceBodySchema = z.object({
  wordId: z.string().min(1, '缺少 wordId'),
  type: wordTypeSchema,
  isCorrect: z.boolean(),
  familiar: z.boolean().optional()
})

export const completeSessionBodySchema = z
  .object({
    bookCode: z.string().trim().min(1, '缺少 bookCode').max(64),
    wordIds: z.array(z.string().trim().min(1)).min(1, 'wordIds 不能为空').max(200),
    sessionToken: z.string().min(1).optional(),
    sessionTokens: z.array(z.string().min(1)).max(50).optional()
  })
  .refine(value => Boolean(value.sessionToken) || Boolean(value.sessionTokens?.length), {
    message: 'sessionToken is required',
    path: ['sessionToken']
  })

export const studyDurationBodySchema = z.object({
  durationMs: z.number().int().min(0).max(2 * 60 * 60 * 1000)
})

export const typingAnswerBodySchema = z.object({
  wordId: z.string().min(1, '缺少 wordId'),
  isCorrect: z.boolean(),
  mode: typingModeSchema.optional()
})

export const chineseReviewBodySchema = z.object({
  pointId: z.string().min(1, '缺少 pointId'),
  answer: z.string().max(5_000).optional(),
  reveal: z.boolean().optional(),
  mode: z.string().trim().max(20).optional(),
  selfRating: z.enum(['', 'known', 'again']).optional()
})

export const idParamsSchema = z.object({
  id: z.string().trim().min(1, '缺少 id').max(64)
})

export const studentNameBodySchema = z.object({
  name: z.string().trim().min(1, '请填写学生姓名').max(20, '姓名过长')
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

export const vocabListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20)
})

export const wordScoresQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  search: z.string().trim().max(64).optional(),
  ids: z.string().trim().max(4000).optional()
})

export const randomCountQuerySchema = z.object({
  count: z.coerce.number().int().min(1).max(50).default(10)
})

export const globalMapQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(20_000).default(20_000)
})

export const dueCountQuerySchema = z.object({
  type: wordTypeSchema.optional()
})

export const typingSummaryQuerySchema = z.object({
  bookCode: z.string().trim().min(1, '缺少 bookCode').max(64),
  mode: typingModeSchema.default('follow')
})

export const chatSendBodySchema = z.object({
  content: z.string().trim().min(1, '消息不能为空').max(2_000),
  bookCode: z.string().trim().min(1).max(64).optional(),
  mode: z.enum(['free', 'challenge', 'roleplay']).optional(),
  scenario: z.string().trim().max(200).optional()
})

export const chatHistoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
})

export const typingMarkBodySchema = z.object({
  wordId: z.string().min(1, '缺少 wordId'),
  favorite: z.boolean().optional(),
  skipMastered: z.boolean().optional()
})

export const typingActivityBodySchema = z.object({
  count: z.coerce.number().int().min(0).max(10_000)
})

export const typingHistoryQuerySchema = z.object({
  end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD'),
  days: z.coerce.number().int().min(7).max(140).default(112)
})

export const typingSessionBodySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD'),
  durationMs: z.coerce.number().int().min(0).max(2 * 60 * 60 * 1000),
  typedChars: z.coerce.number().int().min(0).max(20_000),
  correctChars: z.coerce.number().int().min(0).max(20_000),
  itemCount: z.coerce.number().int().min(1).max(200),
  correctCount: z.coerce.number().int().min(0).max(200),
  kind: z.enum(['words', 'article'])
})

export const typingArticleAnswerBodySchema = z.object({
  articleKey: z.string().min(1),
  sentenceIndex: z.coerce.number().int().min(0),
  isCorrect: z.boolean(),
  linear: z.boolean().optional()
})

export const typingDueQuerySchema = z.object({
  count: z.coerce.number().int().min(1).max(50).default(20)
})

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

const courseFilters = {
  kinds: z.array(z.string().trim().min(1).max(20)).max(20).optional(),
  levels: z.array(z.string().trim().min(1).max(20)).max(20).optional(),
  grades: z.array(z.string().trim().min(1).max(20)).max(20).optional(),
  difficulties: z.array(z.string().trim().min(1).max(20)).max(20).optional(),
  dailyMinutes: z.coerce.number().int().min(5).max(120).optional(),
  newEnergy: z.coerce.number().int().min(0).max(10_000).optional(),
  reviewEnergy: z.coerce.number().int().min(0).max(10_000).optional()
}

export const chineseCourseBodySchema = z.object({
  name: z.string().trim().min(1, '请填写课程名称').max(60),
  note: z.string().trim().max(300).optional(),
  ...courseFilters,
  reviewDefaultTest: z.boolean().optional()
})

export const chineseCoursePreviewBodySchema = z.object({
  ...courseFilters
})

export const chineseCoursePatchBodySchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  note: z.string().trim().max(300).optional(),
  ...courseFilters,
  reviewDefaultTest: z.boolean().optional()
})

const flagSchema = z.enum(['0', '1', 'true', 'false']).transform(value => value === '1' || value === 'true')

export const chineseLibraryQuerySchema = z.object({
  kinds: z.string().optional(),
  levels: z.string().optional(),
  grades: z.string().optional(),
  kind: z.string().optional(),
  level: z.string().optional(),
  grade: z.string().optional(),
  difficulty: z.string().optional(),
  difficulties: z.string().optional(),
  questionType: z.string().optional(),
  audience: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).optional(),
  answers: flagSchema.optional(),
  includeInactive: flagSchema.optional(),
  unlinked: flagSchema.optional(),
  resourceId: z.string().trim().min(1).optional()
})

export const chineseAdminPatchBodySchema = z.record(z.string(), z.any())

export const chineseDraftImportBodySchema = z.object({
  text: z.string().trim().min(1, '导入内容不能为空').max(200_000),
  resourceId: z.string().trim().min(1).optional()
})

export const chineseDraftListQuerySchema = z.object({
  status: z.enum(['draft', 'published', 'discarded']).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).max(100_000).optional()
})

export const chineseDraftPatchBodySchema = z.record(z.string(), z.any())

export const chinesePublishBatchBodySchema = z.object({
  ids: z.array(z.string().min(1)).min(1, '请选择要发布的草稿').max(200)
})

export const pointIdParamsSchema = z.object({
  pointId: z.string().trim().min(1).max(64)
})

export const courseIdParamsSchema = z.object({
  courseId: z.string().trim().min(1).max(64)
})

export const resourceIdParamsSchema = z.object({
  resourceId: z.string().trim().min(1).max(64)
})

export const draftIdParamsSchema = z.object({
  draftId: z.string().trim().min(1).max(64)
})

export const adminMissingWordsQuerySchema = z.object({
  bookCode: z.string().trim().min(1).max(64).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  issueType: z.enum(['missing_cn', 'parse_error']).optional()
})

export const asrStartBodySchema = z.object({
  encoding: z.enum(['lame', 'raw']).optional()
})

export const asrChunkBodySchema = z.object({
  sessionId: z.string().min(1),
  audioBase64: z.string().min(1).max(20_000_000),
  isLast: z.boolean().optional()
})

export const asrEndBodySchema = z.object({
  sessionId: z.string().min(1)
})

export const transcribeBodySchema = z.object({
  audioBase64: z.string().min(1).max(20_000_000),
  mimeType: z.string().trim().max(100).optional()
})

export const assessBodySchema = z.object({
  referenceText: z.string().trim().min(1).max(5_000),
  audioBase64: z.string().min(1).max(20_000_000),
  mimeType: z.string().trim().max(100).optional()
})

export const ttsQuerySchema = z.object({
  word: z.string().trim().min(1, '缺少 word').max(200),
  accent: z.enum(['us', 'uk']).optional(),
  gender: z.enum(['female', 'male']).optional()
})

export type CredentialsBody = z.infer<typeof credentialsBodySchema>
export type RegisterBody = z.infer<typeof registerBodySchema>
export type ChangePasswordBody = z.infer<typeof changePasswordBodySchema>
export type TwoFactorCodeBody = z.infer<typeof twoFactorCodeBodySchema>
export type DisableTwoFactorBody = z.infer<typeof disableTwoFactorBodySchema>
export type CreatePaymentOrderBody = z.infer<typeof createPaymentOrderBodySchema>
export type PayOrderBody = z.infer<typeof payOrderBodySchema>
export type WechatPayBody = z.infer<typeof wechatPayBodySchema>
export type PaymentOrderParams = z.infer<typeof paymentOrderParamsSchema>
export type RegisterPushTokenBody = z.infer<typeof registerPushTokenBodySchema>
export type DeleteAccountBody = z.infer<typeof deleteAccountBodySchema>
export type AdminAuditQuery = z.infer<typeof adminAuditQuerySchema>
export type AdminAccountQuery = z.infer<typeof adminAccountQuerySchema>
export type AdminGrantEntitlementBody = z.infer<typeof adminGrantEntitlementBodySchema>
export type AdminRevokeEntitlementBody = z.infer<typeof adminRevokeEntitlementBodySchema>
export type AdminPlanPatchBody = z.infer<typeof adminPlanPatchBodySchema>
export type AdminUserQuery = z.infer<typeof adminUserQuerySchema>
export type AdminUserPatchBody = z.infer<typeof adminUserPatchBodySchema>
export type CreateClassGroupBody = z.infer<typeof createClassGroupBodySchema>
export type ClassJoinBody = z.infer<typeof classJoinBodySchema>
export type ClassLeaveBody = z.infer<typeof classLeaveBodySchema>
export type ClassGroupParams = z.infer<typeof classGroupParamsSchema>
export type ClassGroupMemberParams = z.infer<typeof classGroupMemberParamsSchema>
export type ClassVipCodeCreateBody = z.infer<typeof classVipCodeCreateBodySchema>
export type ClassVipCodeRedeemBody = z.infer<typeof classVipCodeRedeemBodySchema>
export type ClassCapacityCodeRedeemBody = z.infer<typeof classCapacityCodeRedeemBodySchema>
export type AdminClassCapacityCodeCreateBody = z.infer<typeof adminClassCapacityCodeCreateBodySchema>
export type AdminSettingsPutBody = z.infer<typeof adminSettingsPutBodySchema>
export type AdminClassPatchBody = z.infer<typeof adminClassPatchBodySchema>
export type AdminZhidouAdjustBody = z.infer<typeof adminZhidouAdjustBodySchema>
export type AdminGrantCreditsBody = z.infer<typeof adminGrantCreditsBodySchema>
export type AdminRefundOrderBody = z.infer<typeof adminRefundOrderBodySchema>
export type PlanCodeParams = z.infer<typeof planCodeParamsSchema>
export type RefreshBody = z.infer<typeof refreshBodySchema>
export type SetActiveStudentBody = z.infer<typeof setActiveStudentBodySchema>
export type BookSessionQuery = z.infer<typeof bookSessionQuerySchema>
export type BookMapQuery = z.infer<typeof bookMapQuerySchema>
export type BookMapPageQuery = z.infer<typeof bookMapPageQuerySchema>
export type TypingQueueQuery = z.infer<typeof typingQueueQuerySchema>
export type ScreeningQueueQuery = z.infer<typeof screeningQueueQuerySchema>
export type ScreeningAnswerBody = z.infer<typeof screeningAnswerBodySchema>
export type ChineseTodayQuery = z.infer<typeof chineseTodayQuerySchema>
export type BookCodeParams = z.infer<typeof bookCodeParamsSchema>
export type BookUnitParams = z.infer<typeof bookUnitParamsSchema>
export type BookPreferencesBody = z.infer<typeof bookPreferencesBodySchema>
export type ReviewQuery = z.infer<typeof reviewQuerySchema>
export type HistoryQuery = z.infer<typeof historyQuerySchema>
export type PracticeBody = z.infer<typeof practiceBodySchema>
export type CompleteSessionBody = z.infer<typeof completeSessionBodySchema>
export type TypingAnswerBody = z.infer<typeof typingAnswerBodySchema>
export type ChineseReviewBody = z.infer<typeof chineseReviewBodySchema>
export type IdParams = z.infer<typeof idParamsSchema>
export type StudentNameBody = z.infer<typeof studentNameBodySchema>
export type OnboardBody = z.infer<typeof onboardBodySchema>
export type SubjectBody = z.infer<typeof subjectBodySchema>
export type RoleBody = z.infer<typeof roleBodySchema>
export type VocabListQuery = z.infer<typeof vocabListQuerySchema>
export type WordScoresQuery = z.infer<typeof wordScoresQuerySchema>
export type RandomCountQuery = z.infer<typeof randomCountQuerySchema>
export type GlobalMapQuery = z.infer<typeof globalMapQuerySchema>
export type DueCountQuery = z.infer<typeof dueCountQuerySchema>
export type TypingSummaryQuery = z.infer<typeof typingSummaryQuerySchema>
export type ChatSendBody = z.infer<typeof chatSendBodySchema>
export type ChatHistoryQuery = z.infer<typeof chatHistoryQuerySchema>
export type TypingMarkBody = z.infer<typeof typingMarkBodySchema>
export type TypingActivityBody = z.infer<typeof typingActivityBodySchema>
export type TypingHistoryQuery = z.infer<typeof typingHistoryQuerySchema>
export type TypingSessionBody = z.infer<typeof typingSessionBodySchema>
export type TypingArticleAnswerBody = z.infer<typeof typingArticleAnswerBodySchema>
export type TypingDueQuery = z.infer<typeof typingDueQuerySchema>
export type ChineseCourseBody = z.infer<typeof chineseCourseBodySchema>
export type ChineseCoursePreviewBody = z.infer<typeof chineseCoursePreviewBodySchema>
export type ChineseCoursePatchBody = z.infer<typeof chineseCoursePatchBodySchema>
export type ChineseLibraryQuery = z.infer<typeof chineseLibraryQuerySchema>
export type ChineseDraftImportBody = z.infer<typeof chineseDraftImportBodySchema>
export type ChineseDraftListQuery = z.infer<typeof chineseDraftListQuerySchema>
export type ChinesePublishBatchBody = z.infer<typeof chinesePublishBatchBodySchema>
export type AdminMissingWordsQuery = z.infer<typeof adminMissingWordsQuerySchema>
export type AsrStartBody = z.infer<typeof asrStartBodySchema>
export type AsrChunkBody = z.infer<typeof asrChunkBodySchema>
export type AsrEndBody = z.infer<typeof asrEndBodySchema>
export type TranscribeBody = z.infer<typeof transcribeBodySchema>
export type AssessBody = z.infer<typeof assessBodySchema>
export type TtsQuery = z.infer<typeof ttsQuerySchema>
export type StartVstSessionBody = z.infer<typeof startVstSessionBodySchema>
export type VstAnswerBody = z.infer<typeof vstAnswerBodySchema>
