import { Router } from 'express'
import { authMiddleware } from '../middleware/auth'
import { adminMiddleware } from '../middleware/admin'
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
  revokeEntitlementsHandler
} from '../controllers/admin.controller'
import { getOpsBoardHandler } from '../controllers/ops.controller'
import {
  adjustAdminZhidouHandler,
  getAdminUserHandler,
  patchAdminUserHandler,
  searchAdminUsersHandler
} from '../controllers/admin-users.controller'
import {
  createClassCapacityCodeHandler,
  getAdminSettingsHandler,
  getClassGroupAdminHandler,
  listClassCapacityCodesHandler,
  listClassGroupsHandler,
  patchClassGroupAdminHandler,
  putAdminSettingsHandler
} from '../controllers/class-admin.controller'
import { validateBody, validateParams, validateQuery } from '../validation/validate'
import {
  adminAccountQuerySchema,
  adminAuditQuerySchema,
  adminClassCapacityCodeCreateBodySchema,
  adminClassPatchBodySchema,
  adminGrantCreditsBodySchema,
  adminGrantEntitlementBodySchema,
  adminMissingWordsQuerySchema,
  adminPlanPatchBodySchema,
  adminRefundOrderBodySchema,
  adminRevokeEntitlementBodySchema,
  adminSettingsPutBodySchema,
  adminUserPatchBodySchema,
  adminUserQuerySchema,
  adminZhidouAdjustBodySchema,
  idParamsSchema,
  paymentOrderParamsSchema,
  planCodeParamsSchema
} from '../validation/schemas'

const router = Router()

router.use(authMiddleware, adminMiddleware)

router.get('/ops', getOpsBoardHandler)
router.get('/users', validateQuery(adminUserQuerySchema), searchAdminUsersHandler)
router.get('/users/:id', validateParams(idParamsSchema), getAdminUserHandler)
router.patch('/users/:id', validateParams(idParamsSchema), validateBody(adminUserPatchBodySchema), patchAdminUserHandler)
router.post(
  '/users/:id/zhidou',
  validateParams(idParamsSchema),
  validateBody(adminZhidouAdjustBodySchema),
  adjustAdminZhidouHandler
)

router.get('/settings', getAdminSettingsHandler)
router.put('/settings', validateBody(adminSettingsPutBodySchema), putAdminSettingsHandler)
router.get('/classes', validateQuery(adminUserQuerySchema), listClassGroupsHandler)
router.get('/classes/:id', validateParams(idParamsSchema), getClassGroupAdminHandler)
router.patch(
  '/classes/:id',
  validateParams(idParamsSchema),
  validateBody(adminClassPatchBodySchema),
  patchClassGroupAdminHandler
)
router.get('/class-capacity-codes', listClassCapacityCodesHandler)
router.post(
  '/class-capacity-codes',
  validateBody(adminClassCapacityCodeCreateBodySchema),
  createClassCapacityCodeHandler
)

router.get('/vocabulary/missing/summary', getMissingSummaryHandler)
router.get('/vocabulary/missing', validateQuery(adminMissingWordsQuerySchema), getMissingWordsHandler)
router.get('/audit', validateQuery(adminAuditQuerySchema), getAuditHandler)
router.get('/entitlements', validateQuery(adminAccountQuerySchema), getAccountEntitlementsHandler)
router.post(
  '/entitlements/grant',
  validateBody(adminGrantEntitlementBodySchema),
  grantEntitlementsHandler
)
router.post(
  '/entitlements/revoke',
  validateBody(adminRevokeEntitlementBodySchema),
  revokeEntitlementsHandler
)
router.get('/plans', listPlansAdminHandler)
router.patch(
  '/plans/:code',
  validateParams(planCodeParamsSchema),
  validateBody(adminPlanPatchBodySchema),
  patchPlanHandler
)
router.post(
  '/credits/grant',
  validateBody(adminGrantCreditsBodySchema),
  grantCreditsHandler
)
router.post(
  '/billing/orders/:id/refund',
  validateParams(paymentOrderParamsSchema),
  validateBody(adminRefundOrderBodySchema),
  refundOrderHandler
)

export default router
