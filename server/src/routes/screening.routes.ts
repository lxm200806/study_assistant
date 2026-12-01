import { Router } from 'express'
import { screeningAnswerHandler, screeningQueueHandler } from '../controllers/screening.controller'
import { authMiddleware } from '../middleware/auth'
import { requireScreeningPermission } from '../middleware/entitlement'
import {
  screeningAnswerBodySchema,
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

export default router
