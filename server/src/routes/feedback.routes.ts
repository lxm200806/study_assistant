import { Router } from 'express'
import { authMiddleware } from '../middleware/auth'
import { validateBody } from '../validation/validate'
import { feedbackCreateBodySchema } from '../validation/schemas'
import { createFeedbackHandler, listMyFeedbackHandler } from '../controllers/feedback.controller'
import { asyncHandler } from '../utils/async-handler'

const router = Router()

router.use(authMiddleware)
router.post('/', validateBody(feedbackCreateBodySchema), asyncHandler(createFeedbackHandler))
router.get('/mine', asyncHandler(listMyFeedbackHandler))

export default router
