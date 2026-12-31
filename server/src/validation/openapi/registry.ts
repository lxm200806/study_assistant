import { extendZodWithOpenApi, OpenAPIRegistry } from '@asteasolutions/zod-to-openapi'
import { z } from 'zod'
import {
  adminAuditQuerySchema,
  adminClassCapacityCodeCreateBodySchema,
  adminClassPatchBodySchema,
  adminMissingWordsQuerySchema,
  adminSettingsPutBodySchema,
  adminUserQuerySchema,
  asrChunkBodySchema,
  asrEndBodySchema,
  asrStartBodySchema,
  assessBodySchema,
  bookMapQuerySchema,
  bookPreferencesBodySchema,
  bookSessionQuerySchema,
  bookUnitParamsSchema,
  classCapacityCodeRedeemBodySchema,
  classGroupMemberParamsSchema,
  classGroupParamsSchema,
  classJoinBodySchema,
  classLeaveBodySchema,
  classVipCodeCreateBodySchema,
  classVipCodeRedeemBodySchema,
  createClassGroupBodySchema,
  chatHistoryQuerySchema,
  chatSendBodySchema,
  changePasswordBodySchema,
  chineseAdminPatchBodySchema,
  chineseCourseBodySchema,
  chineseCoursePatchBodySchema,
  chineseCoursePreviewBodySchema,
  chineseDraftImportBodySchema,
  chineseDraftListQuerySchema,
  chineseDraftPatchBodySchema,
  chineseLibraryQuerySchema,
  chinesePublishBatchBodySchema,
  chineseReviewBodySchema,
  chineseTodayQuerySchema,
  completeSessionBodySchema,
  courseIdParamsSchema,
  createPaymentOrderBodySchema,
  credentialsBodySchema,
  deleteAccountBodySchema,
  disableTwoFactorBodySchema,
  draftIdParamsSchema,
  dueCountQuerySchema,
  weeklyReportQuerySchema,
  readingAnalyzeBodySchema,
  globalMapQuerySchema,
  historyQuerySchema,
  idParamsSchema,
  onboardBodySchema,
  bindingConflictResolveBodySchema,
  payOrderBodySchema,
  phoneCodeBodySchema,
  phoneLoginBodySchema,
  wechatPayBodySchema,
  wechatLoginUrlQuerySchema,
  wechatCodeBodySchema,
  wechatPhoneBindBodySchema,
  wechatTicketBodySchema,
  wechatBindQuerySchema,
  pointIdParamsSchema,
  practiceBodySchema,
  practiceBatchBodySchema,
  randomCountQuerySchema,
  refreshBodySchema,
  registerBodySchema,
  registerPushTokenBodySchema,
  resourceIdParamsSchema,
  reviewQuerySchema,
  roleBodySchema,
  screeningAnswerBodySchema,
  screeningAnswerBatchBodySchema,
  screeningQueueQuerySchema,
  setActiveStudentBodySchema,
  startVstSessionBodySchema,
  studentNameBodySchema,
  subjectBodySchema,
  transcribeBodySchema,
  wordScoresQuerySchema,
  ttsQuerySchema,
  twoFactorCodeBodySchema,
  updateProfileBodySchema,
  typingActivityBodySchema,
  typingAnswerBodySchema,
  typingAnswerBatchBodySchema,
  typingArticleAnswerBodySchema,
  typingDueQuerySchema,
  typingHistoryQuerySchema,
  typingMarkBodySchema,
  typingQueueQuerySchema,
  typingSessionBodySchema,
  typingSummaryQuerySchema,
  vocabListQuerySchema,
  vstAnswerBodySchema,
  vstSessionListQuerySchema
} from '../schemas'
import {
  accountBindingsResponseSchema,
  adminResponseSchema,
  anyDataResponseSchema,
  bindingConflictResolveResponseSchema,
  bindingResultResponseSchema,
  billingOrderResponseSchema,
  billingOrdersResponseSchema,
  billingPlansResponseSchema,
  bookDetailResponseSchema,
  bookListResponseSchema,
  bookPreferencesResponseSchema,
  bookUnitResponseSchema,
  bookUnitsResponseSchema,
  chineseArrayResponseSchema,
  chineseObjectResponseSchema,
  bookMapResponseSchema,
  bookProgressResponseSchema,
  bookRandomResponseSchema,
  bookSessionResponseSchema,
  chatHistoryResponseSchema,
  chatQuotaResponseSchema,
  chatSendResponseSchema,
  chineseReviewResponseSchema,
  chineseTodayResponseSchema,
  completeSessionResponseSchema,
  dailyStatsResponseSchema,
  dueCountResponseSchema,
  entitlementsResponseSchema,
  globalMapResponseSchema,
  historyResponseSchema,
  practiceResponseSchema,
  practiceBatchResponseSchema,
  profileResponseSchema,
  pushTokenRegistrationResponseSchema,
  pushTokenRemovalResponseSchema,
  wechatPaymentResponseSchema,
  wechatOAuthUrlResponseSchema,
  wechatBindResponseSchema,
  refreshResponseSchema,
  reloginRequiredResponseSchema,
  reviewResponseSchema,
  screeningAnswerResponseSchema,
  screeningQueueResponseSchema,
  sessionsResponseSchema,
  setActiveStudentResponseSchema,
  simpleSuccessResponseSchema,
  speechResponseSchema,
  twoFactorSetupResponseSchema,
  twoFactorStatusResponseSchema,
  twoFactorToggleResponseSchema,
  studentMutationResponseSchema,
  studentsResponseSchema,
  tokenResponseSchema,
  userMutationResponseSchema,
  vocabDetailResponseSchema,
  vocabListResponseSchema,
  vocabStatsResponseSchema,
  wordScoresResponseSchema,
  typingActivityResponseSchema,
  typingAnswerResponseSchema,
  typingArticleAnswerResponseSchema,
  typingArticleResponseSchema,
  typingArticlesResponseSchema,
  typingDueArticlesResponseSchema,
  typingFlushReviewsResponseSchema,
  typingHistoryResponseSchema,
  typingMarkResponseSchema,
  typingQueueResponseSchema,
  typingSessionResponseSchema,
  typingSummaryResponseSchema,
  weeklyReportResponseSchema,
  readingPassagesResponseSchema,
  readingAnalyzeResponseSchema,
  vstActiveSessionResponseSchema,
  vstAnswerResponseSchema,
  vstSessionListResponseSchema,
  vstSessionResponseSchema
} from '../responses'

extendZodWithOpenApi(z)

export const registry = new OpenAPIRegistry()

export const credentials = registry.register('CredentialsBody', credentialsBodySchema)
export const registerBody = registry.register('RegisterBody', registerBodySchema)
export const refresh = registry.register('RefreshBody', refreshBodySchema)
export const activeStudent = registry.register('SetActiveStudentBody', setActiveStudentBodySchema)
export const onboardBody = registry.register('OnboardBody', onboardBodySchema)
export const subjectBody = registry.register('SubjectBody', subjectBodySchema)
export const studentNameBody = registry.register('StudentNameBody', studentNameBodySchema)
export const updateProfileBody = registry.register('UpdateProfileBody', updateProfileBodySchema)
export const roleBody = registry.register('RoleBody', roleBodySchema)
export const vocabListQuery = registry.register('VocabListQuery', vocabListQuerySchema)
export const wordScoresQuery = registry.register('WordScoresQuery', wordScoresQuerySchema)
export const randomCountQuery = registry.register('RandomCountQuery', randomCountQuerySchema)
export const globalMapQuery = registry.register('GlobalMapQuery', globalMapQuerySchema)
export const dueCountQuery = registry.register('DueCountQuery', dueCountQuerySchema)
export const weeklyReportQuery = registry.register('WeeklyReportQuery', weeklyReportQuerySchema)
export const readingAnalyzeBody = registry.register('ReadingAnalyzeBody', readingAnalyzeBodySchema)
export const readingPassagesResponse = registry.register('ReadingPassagesResponse', readingPassagesResponseSchema)
export const readingAnalyzeResponse = registry.register('ReadingAnalyzeResponse', readingAnalyzeResponseSchema)
export const bookSessionQuery = registry.register('BookSessionQuery', bookSessionQuerySchema)
export const bookPreferencesBody = registry.register('BookPreferencesBody', bookPreferencesBodySchema)
export const createClassGroupBody = registry.register('CreateClassGroupBody', createClassGroupBodySchema)
export const classJoinBody = registry.register('ClassJoinBody', classJoinBodySchema)
export const classLeaveBody = registry.register('ClassLeaveBody', classLeaveBodySchema)
export const classGroupParams = registry.register('ClassGroupParams', classGroupParamsSchema)
export const classGroupMemberParams = registry.register(
  'ClassGroupMemberParams',
  classGroupMemberParamsSchema
)
export const classVipCodeCreateBody = registry.register(
  'ClassVipCodeCreateBody',
  classVipCodeCreateBodySchema
)
export const classVipCodeRedeemBody = registry.register(
  'ClassVipCodeRedeemBody',
  classVipCodeRedeemBodySchema
)
export const classCapacityCodeRedeemBody = registry.register(
  'ClassCapacityCodeRedeemBody',
  classCapacityCodeRedeemBodySchema
)
export const adminClassCapacityCodeCreateBody = registry.register(
  'AdminClassCapacityCodeCreateBody',
  adminClassCapacityCodeCreateBodySchema
)
export const adminSettingsPutBody = registry.register('AdminSettingsPutBody', adminSettingsPutBodySchema)
export const adminClassPatchBody = registry.register('AdminClassPatchBody', adminClassPatchBodySchema)
export const adminClassQuery = registry.register('AdminClassQuery', adminUserQuerySchema)
export const bookMapQuery = registry.register('BookMapQuery', bookMapQuerySchema)
export const typingQueueQuery = registry.register('TypingQueueQuery', typingQueueQuerySchema)
export const screeningQueueQuery = registry.register('ScreeningQueueQuery', screeningQueueQuerySchema)
export const screeningAnswerBody = registry.register(
  'ScreeningAnswerBody',
  screeningAnswerBodySchema
)
export const screeningAnswerBatchBody = registry.register(
  'ScreeningAnswerBatchBody',
  screeningAnswerBatchBodySchema
)
export const chineseTodayQuery = registry.register('ChineseTodayQuery', chineseTodayQuerySchema)
export const reviewQuery = registry.register('ReviewQuery', reviewQuerySchema)
export const historyQuery = registry.register('HistoryQuery', historyQuerySchema)
export const typingSummaryQuery = registry.register('TypingSummaryQuery', typingSummaryQuerySchema)
export const typingMarkBody = registry.register('TypingMarkBody', typingMarkBodySchema)
export const typingActivityBody = registry.register('TypingActivityBody', typingActivityBodySchema)
export const typingHistoryQuery = registry.register('TypingHistoryQuery', typingHistoryQuerySchema)
export const typingSessionBody = registry.register('TypingSessionBody', typingSessionBodySchema)
export const typingArticleAnswerBody = registry.register(
  'TypingArticleAnswerBody',
  typingArticleAnswerBodySchema
)
export const typingDueQuery = registry.register('TypingDueQuery', typingDueQuerySchema)
export const idParams = registry.register('IdParams', idParamsSchema)
export const pointIdParams = registry.register('PointIdParams', pointIdParamsSchema)
export const courseIdParams = registry.register('CourseIdParams', courseIdParamsSchema)
export const resourceIdParams = registry.register('ResourceIdParams', resourceIdParamsSchema)
export const draftIdParams = registry.register('DraftIdParams', draftIdParamsSchema)
export const chineseCourseBody = registry.register('ChineseCourseBody', chineseCourseBodySchema)
export const chineseCoursePreviewBody = registry.register(
  'ChineseCoursePreviewBody',
  chineseCoursePreviewBodySchema
)
export const chineseCoursePatchBody = registry.register(
  'ChineseCoursePatchBody',
  chineseCoursePatchBodySchema
)
export const chineseLibraryQuery = registry.register('ChineseLibraryQuery', chineseLibraryQuerySchema)
export const chineseAdminPatchBody = registry.register(
  'ChineseAdminPatchBody',
  chineseAdminPatchBodySchema
)
export const chineseDraftImportBody = registry.register(
  'ChineseDraftImportBody',
  chineseDraftImportBodySchema
)
export const chineseDraftListQuery = registry.register(
  'ChineseDraftListQuery',
  chineseDraftListQuerySchema
)
export const chineseDraftPatchBody = registry.register(
  'ChineseDraftPatchBody',
  chineseDraftPatchBodySchema
)
export const chinesePublishBatchBody = registry.register(
  'ChinesePublishBatchBody',
  chinesePublishBatchBodySchema
)
export const adminMissingWordsQuery = registry.register(
  'AdminMissingWordsQuery',
  adminMissingWordsQuerySchema
)
export const adminAuditQuery = registry.register('AdminAuditQuery', adminAuditQuerySchema)
export const deleteAccountBody = registry.register('DeleteAccountBody', deleteAccountBodySchema)
export const disableTwoFactorBody = registry.register(
  'DisableTwoFactorBody',
  disableTwoFactorBodySchema
)
export const changePasswordBody = registry.register('ChangePasswordBody', changePasswordBodySchema)
export const twoFactorCodeBody = registry.register('TwoFactorCodeBody', twoFactorCodeBodySchema)
export const asrStartBody = registry.register('AsrStartBody', asrStartBodySchema)
export const asrChunkBody = registry.register('AsrChunkBody', asrChunkBodySchema)
export const asrEndBody = registry.register('AsrEndBody', asrEndBodySchema)
export const transcribeBody = registry.register('TranscribeBody', transcribeBodySchema)
export const assessBody = registry.register('AssessBody', assessBodySchema)
export const ttsQuery = registry.register('TtsQuery', ttsQuerySchema)
export const chatSendBody = registry.register('ChatSendBody', chatSendBodySchema)
export const chatHistoryQuery = registry.register('ChatHistoryQuery', chatHistoryQuerySchema)
export const practiceBody = registry.register('PracticeBody', practiceBodySchema)
export const practiceBatchBody = registry.register('PracticeBatchBody', practiceBatchBodySchema)
export const startVstSessionBody = registry.register(
  'StartVstSessionBody',
  startVstSessionBodySchema
)
export const vstAnswerBody = registry.register('VstAnswerBody', vstAnswerBodySchema)
export const vstSessionListQuery = registry.register(
  'VstSessionListQuery',
  vstSessionListQuerySchema
)
export const vstSessionResponse = registry.register('VstSessionResponse', vstSessionResponseSchema)
export const vstActiveSessionResponse = registry.register(
  'VstActiveSessionResponse',
  vstActiveSessionResponseSchema
)
export const vstSessionListResponse = registry.register(
  'VstSessionListResponse',
  vstSessionListResponseSchema
)
export const vstAnswerResponse = registry.register('VstAnswerResponse', vstAnswerResponseSchema)
export const completeSessionBody = registry.register('CompleteSessionBody', completeSessionBodySchema)
export const createPaymentOrderBody = registry.register(
  'CreatePaymentOrderBody',
  createPaymentOrderBodySchema
)
export const payOrderBody = registry.register('PayOrderBody', payOrderBodySchema)
export const wechatPayBody = registry.register('WechatPayBody', wechatPayBodySchema)
export const registerPushTokenBody = registry.register(
  'RegisterPushTokenBody',
  registerPushTokenBodySchema
)
export const paymentOrderParams = registry.register(
  'PaymentOrderIdParams',
  z.object({ id: z.string().min(1) })
)
export const typingAnswerBody = registry.register('TypingAnswerBody', typingAnswerBodySchema)
export const typingAnswerBatchBody = registry.register('TypingAnswerBatchBody', typingAnswerBatchBodySchema)
export const chineseReviewBody = registry.register('ChineseReviewBody', chineseReviewBodySchema)
export const bookParams = registry.register('BookCodeParams', z.object({ code: z.string().min(1) }))
export const bookUnitParams = registry.register('BookUnitParams', bookUnitParamsSchema)
export const courseParams = registry.register('CourseIdParams', z.object({ courseId: z.string().min(1) }))

export const tokenResponse = registry.register('TokenResponse', tokenResponseSchema)
export const refreshResponse = registry.register('RefreshResponse', refreshResponseSchema)
export const simpleSuccessResponse = registry.register(
  'SimpleSuccessResponse',
  simpleSuccessResponseSchema
)
export const reloginRequiredResponse = registry.register(
  'ReloginRequiredResponse',
  reloginRequiredResponseSchema
)
export const billingPlansResponse = registry.register(
  'BillingPlansResponse',
  billingPlansResponseSchema
)
export const billingOrderResponse = registry.register(
  'BillingOrderResponse',
  billingOrderResponseSchema
)
export const billingOrdersResponse = registry.register(
  'BillingOrdersResponse',
  billingOrdersResponseSchema
)
export const wechatPaymentResponse = registry.register(
  'WechatPaymentResponse',
  wechatPaymentResponseSchema
)
export const pushTokenRegistrationResponse = registry.register(
  'PushTokenRegistrationResponse',
  pushTokenRegistrationResponseSchema
)
export const pushTokenRemovalResponse = registry.register(
  'PushTokenRemovalResponse',
  pushTokenRemovalResponseSchema
)
export const dailyStatsResponse = registry.register('DailyStatsResponse', dailyStatsResponseSchema)
export const weeklyReportResponse = registry.register(
  'WeeklyReportResponse',
  weeklyReportResponseSchema
)
export const entitlementsResponse = registry.register(
  'EntitlementsResponse',
  entitlementsResponseSchema
)
export const sessionsResponse = registry.register('SessionsResponse', sessionsResponseSchema)
export const anyDataResponse = registry.register('AnyDataResponse', anyDataResponseSchema)
export const twoFactorStatusResponse = registry.register(
  'TwoFactorStatusResponse',
  twoFactorStatusResponseSchema
)
export const twoFactorSetupResponse = registry.register(
  'TwoFactorSetupResponse',
  twoFactorSetupResponseSchema
)
export const twoFactorToggleResponse = registry.register(
  'TwoFactorToggleResponse',
  twoFactorToggleResponseSchema
)
export const activeStudentResponse = registry.register(
  'SetActiveStudentResponse',
  setActiveStudentResponseSchema
)
export const profileResponse = registry.register('ProfileResponse', profileResponseSchema)
export const studentsResponse = registry.register('StudentsResponse', studentsResponseSchema)
export const studentMutationResponse = registry.register(
  'StudentMutationResponse',
  studentMutationResponseSchema
)
export const userMutationResponse = registry.register('UserMutationResponse', userMutationResponseSchema)
export const vocabListResponse = registry.register('VocabListResponse', vocabListResponseSchema)
export const vocabDetailResponse = registry.register('VocabDetailResponse', vocabDetailResponseSchema)
export const vocabStatsResponse = registry.register('VocabStatsResponse', vocabStatsResponseSchema)
export const wordScoresResponse = registry.register('WordScoresResponse', wordScoresResponseSchema)
export const globalMapResponse = registry.register('GlobalMapResponse', globalMapResponseSchema)
export const bookProgressResponse = registry.register('BookProgressResponse', bookProgressResponseSchema)
export const dueCountResponse = registry.register('DueCountResponse', dueCountResponseSchema)
export const bookRandomResponse = registry.register('BookRandomResponse', bookRandomResponseSchema)
export const bookSessionResponse = registry.register('BookSessionResponse', bookSessionResponseSchema)
export const bookMapResponse = registry.register('BookMapResponse', bookMapResponseSchema)
export const practiceResponse = registry.register('PracticeResponse', practiceResponseSchema)
export const practiceBatchResponse = registry.register('PracticeBatchResponse', practiceBatchResponseSchema)
export const completeSessionResponse = registry.register(
  'CompleteSessionResponse',
  completeSessionResponseSchema
)
export const typingQueueResponse = registry.register('TypingQueueResponse', typingQueueResponseSchema)
export const typingAnswerResponse = registry.register('TypingAnswerResponse', typingAnswerResponseSchema)
export const typingAnswerBatchResponse = registry.register(
  'TypingAnswerBatchResponse',
  z.object({ results: z.array(typingAnswerResponseSchema) })
)
export const typingFlushReviewsResponse = registry.register(
  'TypingFlushReviewsResponse',
  typingFlushReviewsResponseSchema
)
export const screeningQueueResponse = registry.register(
  'ScreeningQueueResponse',
  screeningQueueResponseSchema
)
export const screeningAnswerResponse = registry.register(
  'ScreeningAnswerResponse',
  screeningAnswerResponseSchema
)
export const screeningAnswerBatchResponse = registry.register(
  'ScreeningAnswerBatchResponse',
  z.object({ results: z.array(screeningAnswerResponseSchema) })
)
export const chineseTodayResponse = registry.register('ChineseTodayResponse', chineseTodayResponseSchema)
export const chineseReviewResponse = registry.register('ChineseReviewResponse', chineseReviewResponseSchema)
export const bookListResponse = registry.register('BookListResponse', bookListResponseSchema)
export const bookDetailResponse = registry.register('BookDetailResponse', bookDetailResponseSchema)
export const bookUnitsResponse = registry.register('BookUnitsResponse', bookUnitsResponseSchema)
export const bookUnitResponse = registry.register('BookUnitResponse', bookUnitResponseSchema)
export const bookPreferencesResponse = registry.register(
  'BookPreferencesResponse',
  bookPreferencesResponseSchema
)
export const reviewResponse = registry.register('ReviewResponse', reviewResponseSchema)
export const historyResponse = registry.register('HistoryResponse', historyResponseSchema)
export const typingSummaryResponse = registry.register('TypingSummaryResponse', typingSummaryResponseSchema)
export const chatSendResponse = registry.register('ChatSendResponse', chatSendResponseSchema)
export const chatHistoryResponse = registry.register('ChatHistoryResponse', chatHistoryResponseSchema)
export const chatQuotaResponse = registry.register('ChatQuotaResponse', chatQuotaResponseSchema)
export const typingMarkResponse = registry.register('TypingMarkResponse', typingMarkResponseSchema)
export const typingActivityResponse = registry.register(
  'TypingActivityResponse',
  typingActivityResponseSchema
)
export const typingHistoryResponse = registry.register('TypingHistoryResponse', typingHistoryResponseSchema)
export const typingSessionResponse = registry.register('TypingSessionResponse', typingSessionResponseSchema)
export const typingArticlesResponse = registry.register(
  'TypingArticlesResponse',
  typingArticlesResponseSchema
)
export const typingArticleResponse = registry.register('TypingArticleResponse', typingArticleResponseSchema)
export const typingDueArticlesResponse = registry.register(
  'TypingDueArticlesResponse',
  typingDueArticlesResponseSchema
)
export const typingArticleAnswerResponse = registry.register(
  'TypingArticleAnswerResponse',
  typingArticleAnswerResponseSchema
)
export const chineseObjectResponse = registry.register(
  'ChineseObjectResponse',
  chineseObjectResponseSchema
)
export const chineseArrayResponse = registry.register('ChineseArrayResponse', chineseArrayResponseSchema)
export const adminResponse = registry.register('AdminResponse', adminResponseSchema)
export const speechResponse = registry.register('SpeechResponse', speechResponseSchema)
export const wechatLoginUrlQuery = registry.register('WechatLoginUrlQuery', wechatLoginUrlQuerySchema)
export const wechatTicketBody = registry.register('WechatTicketBody', wechatTicketBodySchema)
export const wechatBindQuery = registry.register('WechatBindQuery', wechatBindQuerySchema)
export const wechatCodeBody = registry.register('WechatCodeBody', wechatCodeBodySchema)
export const phoneCodeBody = registry.register('PhoneCodeBody', phoneCodeBodySchema)
export const phoneLoginBody = registry.register('PhoneLoginBody', phoneLoginBodySchema)
export const wechatPhoneBindBody = registry.register('WechatPhoneBindBody', wechatPhoneBindBodySchema)
export const bindingConflictResolveBody = registry.register(
  'BindingConflictResolveBody',
  bindingConflictResolveBodySchema
)
export const wechatOAuthUrlResponse = registry.register(
  'WechatOAuthUrlResponse',
  wechatOAuthUrlResponseSchema
)
export const wechatBindResponse = registry.register('WechatBindResponse', wechatBindResponseSchema)
export const accountBindingsResponse = registry.register(
  'AccountBindingsResponse',
  accountBindingsResponseSchema
)
export const bindingResultResponse = registry.register(
  'BindingResultResponse',
  bindingResultResponseSchema
)
export const bindingConflictResolveResponse = registry.register(
  'BindingConflictResolveResponse',
  bindingConflictResolveResponseSchema
)

export const badRequest = { description: '请求参数不正确' }
export const success = (schema: z.ZodTypeAny) => ({
  description: '成功',
  content: { 'application/json': { schema } }
})
