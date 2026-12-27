import { Router } from 'express'
import { readingAnalyzeHandler, readingPassagesHandler } from '../controllers/reading.controller'
import { authMiddleware } from '../middleware/auth'
import { validateBody } from '../validation/validate'
import { readingAnalyzeBodySchema } from '../validation/schemas'

const router = Router()

router.get('/passages', authMiddleware, readingPassagesHandler)
router.post('/analyze', authMiddleware, validateBody(readingAnalyzeBodySchema), readingAnalyzeHandler)

export default router
