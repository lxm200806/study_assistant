import { Router } from 'express'
import { answerVstHandler, getVstHandler, startVstHandler } from '../controllers/vst.controller'
import { authMiddleware } from '../middleware/auth'
import { idempotency } from '../middleware/idempotency'
import { validateBody, validateParams } from '../validation/validate'
import {
  idParamsSchema,
  startVstSessionBodySchema,
  vstAnswerBodySchema
} from '../validation/schemas'

const router = Router()

router.post(
  '/sessions',
  authMiddleware,
  validateBody(startVstSessionBodySchema),
  idempotency(),
  startVstHandler
)
router.get('/sessions/:id', authMiddleware, validateParams(idParamsSchema), getVstHandler)
router.post(
  '/sessions/:id/answers',
  authMiddleware,
  validateParams(idParamsSchema),
  validateBody(vstAnswerBodySchema),
  idempotency(),
  answerVstHandler
)

export default router