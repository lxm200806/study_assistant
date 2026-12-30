import { Router } from 'express'
import {
  practiceHandler,
  practiceBatchHandler,
  getReviewHandler,
  getHistoryHandler,
  completeSessionHandler
} from '../controllers/training.controller'
import { authMiddleware } from '../middleware/auth'
import { idempotency } from '../middleware/idempotency'
import { requireTrainingPermission } from '../middleware/entitlement'
import { validateBody, validateQuery } from '../validation/validate'
import {
  completeSessionBodySchema,
  historyQuerySchema,
  practiceBodySchema,
  practiceBatchBodySchema,
  reviewQuerySchema
} from '../validation/schemas'

const router = Router()

router.post(
  '/practice',
  authMiddleware,
  validateBody(practiceBodySchema),
  requireTrainingPermission,
  idempotency(),
  practiceHandler
)
router.post(
  '/practice/batch',
  authMiddleware,
  validateBody(practiceBatchBodySchema),
  requireTrainingPermission,
  idempotency(),
  practiceBatchHandler
)
router.post('/session/complete', authMiddleware, validateBody(completeSessionBodySchema), idempotency(), completeSessionHandler)
router.get(
  '/review',
  authMiddleware,
  validateQuery(reviewQuerySchema),
  requireTrainingPermission,
  getReviewHandler
)
router.get('/history', authMiddleware, validateQuery(historyQuerySchema), getHistoryHandler)

export default router
