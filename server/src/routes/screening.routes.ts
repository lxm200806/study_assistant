import { Router } from 'express'
import { screeningAnswerBatchHandler, screeningAnswerHandler, screeningQueueHandler } from '../controllers/screening.controller'
import { authMiddleware } from '../middleware/auth'
import { idempotency } from '../middleware/idempotency'
import { requireScreeningPermission } from '../middleware/entitlement'
import {
  screeningAnswerBodySchema,
  screeningAnswerBatchBodySchema,
  screeningQueueQuerySchema
} from '../validation/schemas'
import { validateBody, validateQuery } from '../validation/validate'

const router = Router()

router.get(
  '/queue',
  authMiddleware,
  validateQuery(screeningQueueQuerySchema),
  requireScreeningPermission,
  screeningQueueHandler
)
router.post(
  '/answer',
  authMiddleware,
  validateBody(screeningAnswerBodySchema),
  requireScreeningPermission,
  screeningAnswerHandler
)
router.post(
  '/answer/batch',
  authMiddleware,
  validateBody(screeningAnswerBatchBodySchema),
  requireScreeningPermission,
  idempotency(),
  screeningAnswerBatchHandler
)

export default router
