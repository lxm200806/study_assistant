import { Router } from 'express'
import {
  abandonVstHandler,
  activeVstHandler,
  answerVstHandler,
  getVstHandler,
  listVstHandler,
  startVstHandler
} from '../controllers/vst.controller'
import { authMiddleware } from '../middleware/auth'
import { requireVstPermission } from '../middleware/entitlement'
import { idempotency } from '../middleware/idempotency'
import { validateBody, validateParams, validateQuery } from '../validation/validate'
import {
  idParamsSchema,
  startVstSessionBodySchema,
  vstAnswerBodySchema,
  vstSessionListQuerySchema
} from '../validation/schemas'

const router = Router()

router.post(
  '/sessions',
  authMiddleware,
  validateBody(startVstSessionBodySchema),
  requireVstPermission,
  idempotency(),
  startVstHandler
)
router.get('/sessions/active', authMiddleware, activeVstHandler)
router.get(
  '/sessions',
  authMiddleware,
  validateQuery(vstSessionListQuerySchema),
  listVstHandler
)
router.get('/sessions/:id', authMiddleware, validateParams(idParamsSchema), getVstHandler)
router.post(
  '/sessions/:id/abandon',
  authMiddleware,
  validateParams(idParamsSchema),
  idempotency(),
  abandonVstHandler
)
router.post(
  '/sessions/:id/answers',
  authMiddleware,
  validateParams(idParamsSchema),
  validateBody(vstAnswerBodySchema),
  idempotency(),
  answerVstHandler
)

export default router
