import { Router } from 'express'
import { authMiddleware } from '../middleware/auth'
import { adminMiddleware, requireAdminRole } from '../middleware/admin'
import {
  getAccountEntitlementsHandler,
  getAuditHandler,
  getMissingSummaryHandler,
  getMissingWordsHandler,
  grantCreditsHandler,
  grantEntitlementsHandler,
  listPlansAdminHandler,
  patchPlanHandler,
  refundOrderHandler,
  revokeEntitlementsHandler,
  syncRefundHandler
} from '../controllers/admin.controller'
import { getOpsBoardHandler } from '../controllers/ops.controller'
import { getAdminOrderHandler, listAdminOrdersHandler } from '../controllers/admin-orders.controller'
import {
  adjustAdminZhidouHandler,
  getAdminMeHandler,
  getAdminUserHandler,
  listAdminUserSessionsHandler,
  logoutAdminUserHandler,
  mergeAdminUsersHandler,
  patchAdminUserHandler,
  searchAdminUsersHandler
} from '../controllers/admin-users.controller'
import { getAdminDashboardHandler } from '../controllers/admin-dashboard.controller'
import {
  exportOrdersHandler,
  exportRevenueHandler,
  exportUsersHandler,
  getReconciliationHandler,
  verifyWechatBillHandler
} from '../controllers/admin-finance.controller'
import {
  listPermissionsHandler,
  listSubscriptionsHandler,
  testAlertHandler
} from '../controllers/admin-operations.controller'
import { getContentOverviewHandler, listContentBooksHandler } from '../controllers/admin-content.controller'
import {
  listAdminFeedbackHandler,
  patchAdminFeedbackHandler
} from '../controllers/admin-feedback.controller'
import {
  getWechatOaConversationHandler,
  listWechatOaConversationsHandler,
  replyWechatOaHandler
} from '../controllers/admin-wechat-oa.controller'
import {
  createClassCapacityCodeHandler,
  getAdminSettingsHandler,
  getClassGroupAdminHandler,
  listClassCapacityCodesHandler,
  listClassGroupsHandler,
  patchClassGroupAdminHandler,
  putAdminSettingsHandler
} from '../controllers/class-admin.controller'
import { getAdminBotHandler, putAdminBotControlHandler } from '../controllers/admin-bot.controller'
import { validateBody, validateParams, validateQuery } from '../validation/validate'
import {
  adminAccountQuerySchema,
  adminAuditQuerySchema,
  adminBotControlBodySchema,
  adminClassCapacityCodeCreateBodySchema,
  adminClassPatchBodySchema,
  adminDashboardQuerySchema,
  adminExportRevenueQuerySchema,
  adminFeedbackPatchBodySchema,
  adminFeedbackQuerySchema,
  adminFinanceQuerySchema,
  adminGrantCreditsBodySchema,
  adminGrantEntitlementBodySchema,
  adminMergeBodySchema,
  adminMissingWordsQuerySchema,
  adminOrderListQuerySchema,
  adminPlanPatchBodySchema,
  adminRefundOrderBodySchema,
  adminRevokeEntitlementBodySchema,
  adminSettingsPutBodySchema,
  adminSubscriptionQuerySchema,
  adminUserListQuerySchema,
  adminUserPatchBodySchema,
  adminUserQuerySchema,
  adminUserSessionsQuerySchema,
  adminWechatBillBodySchema,
  adminWechatOaConversationQuerySchema,
  adminWechatOaMessagesQuerySchema,
  adminWechatOaReplyBodySchema,
  adminZhidouAdjustBodySchema,
  idParamsSchema,
  paymentOrderParamsSchema,
  planCodeParamsSchema
} from '../validation/schemas'

const router = Router()

router.use(authMiddleware, adminMiddleware)

const opsAdmin = requireAdminRole('super_admin', 'ops')
const supportAdmin = requireAdminRole('super_admin', 'ops', 'support')
const financeAdmin = requireAdminRole('super_admin', 'finance')
const superAdmin = requireAdminRole('super_admin')

router.get('/me', getAdminMeHandler)
router.get('/ops', getOpsBoardHandler)
router.get('/dashboard', validateQuery(adminDashboardQuerySchema), getAdminDashboardHandler)

router.get('/users', validateQuery(adminUserListQuerySchema), searchAdminUsersHandler)
router.get('/users/:id', validateParams(idParamsSchema), getAdminUserHandler)
router.get(
  '/users/:id/sessions',
  validateParams(idParamsSchema),
  validateQuery(adminUserSessionsQuerySchema),
  listAdminUserSessionsHandler
)
router.patch(
  '/users/:id',
  opsAdmin,
  validateParams(idParamsSchema),
  validateBody(adminUserPatchBodySchema),
  patchAdminUserHandler
)
router.post(
  '/users/:id/logout-all',
  opsAdmin,
  validateParams(idParamsSchema),
  logoutAdminUserHandler
)
router.post(
  '/users/:id/zhidou',
  opsAdmin,
  validateParams(idParamsSchema),
  validateBody(adminZhidouAdjustBodySchema),
  adjustAdminZhidouHandler
)
router.post(
  '/users/merge',
  superAdmin,
  validateBody(adminMergeBodySchema),
  mergeAdminUsersHandler
)

router.get('/orders', validateQuery(adminOrderListQuerySchema), listAdminOrdersHandler)
router.get('/orders/:id', validateParams(paymentOrderParamsSchema), getAdminOrderHandler)
router.post(
  '/billing/orders/:id/refund',
  financeAdmin,
  validateParams(paymentOrderParamsSchema),
  validateBody(adminRefundOrderBodySchema),
  refundOrderHandler
)
router.post(
  '/billing/refunds/:id/sync',
  financeAdmin,
  validateParams(idParamsSchema),
  syncRefundHandler
)

router.get('/exports/orders', financeAdmin, validateQuery(adminOrderListQuerySchema), exportOrdersHandler)
router.get('/exports/users', financeAdmin, validateQuery(adminUserListQuerySchema), exportUsersHandler)
router.get(
  '/exports/revenue',
  financeAdmin,
  validateQuery(adminExportRevenueQuerySchema),
  exportRevenueHandler
)

router.get('/finance/reconciliation', validateQuery(adminFinanceQuerySchema), getReconciliationHandler)
router.post(
  '/finance/wechat-bill/verify',
  financeAdmin,
  validateBody(adminWechatBillBodySchema),
  verifyWechatBillHandler
)

router.get('/operations/permissions', listPermissionsHandler)
router.get(
  '/operations/subscriptions',
  validateQuery(adminSubscriptionQuerySchema),
  listSubscriptionsHandler
)
router.post('/alerts/test', superAdmin, testAlertHandler)

router.get('/feedback', validateQuery(adminFeedbackQuerySchema), listAdminFeedbackHandler)
router.patch(
  '/feedback/:id',
  supportAdmin,
  validateParams(idParamsSchema),
  validateBody(adminFeedbackPatchBodySchema),
  patchAdminFeedbackHandler
)

router.get(
  '/wechat-oa/conversations',
  supportAdmin,
  validateQuery(adminWechatOaConversationQuerySchema),
  listWechatOaConversationsHandler
)
router.get(
  '/wechat-oa/messages',
  supportAdmin,
  validateQuery(adminWechatOaMessagesQuerySchema),
  getWechatOaConversationHandler
)
router.post(
  '/wechat-oa/reply',
  supportAdmin,
  validateBody(adminWechatOaReplyBodySchema),
  replyWechatOaHandler
)

router.get('/content/overview', getContentOverviewHandler)
router.get('/content/books', listContentBooksHandler)

router.get('/settings', getAdminSettingsHandler)
router.put('/settings', opsAdmin, validateBody(adminSettingsPutBodySchema), putAdminSettingsHandler)
router.get('/bot', getAdminBotHandler)
router.put('/bot/control', opsAdmin, validateBody(adminBotControlBodySchema), putAdminBotControlHandler)
router.get('/classes', validateQuery(adminUserQuerySchema), listClassGroupsHandler)
router.get('/classes/:id', validateParams(idParamsSchema), getClassGroupAdminHandler)
router.patch(
  '/classes/:id',
  opsAdmin,
  validateParams(idParamsSchema),
  validateBody(adminClassPatchBodySchema),
  patchClassGroupAdminHandler
)
router.get('/class-capacity-codes', listClassCapacityCodesHandler)
router.post(
  '/class-capacity-codes',
  opsAdmin,
  validateBody(adminClassCapacityCodeCreateBodySchema),
  createClassCapacityCodeHandler
)

router.get('/vocabulary/missing/summary', getMissingSummaryHandler)
router.get('/vocabulary/missing', validateQuery(adminMissingWordsQuerySchema), getMissingWordsHandler)
router.get('/audit', validateQuery(adminAuditQuerySchema), getAuditHandler)
router.get('/entitlements', validateQuery(adminAccountQuerySchema), getAccountEntitlementsHandler)
router.post(
  '/entitlements/grant',
  opsAdmin,
  validateBody(adminGrantEntitlementBodySchema),
  grantEntitlementsHandler
)
router.post(
  '/entitlements/revoke',
  opsAdmin,
  validateBody(adminRevokeEntitlementBodySchema),
  revokeEntitlementsHandler
)
router.get('/plans', listPlansAdminHandler)
router.patch(
  '/plans/:code',
  opsAdmin,
  validateParams(planCodeParamsSchema),
  validateBody(adminPlanPatchBodySchema),
  patchPlanHandler
)
router.post(
  '/credits/grant',
  opsAdmin,
  validateBody(adminGrantCreditsBodySchema),
  grantCreditsHandler
)

export default router
