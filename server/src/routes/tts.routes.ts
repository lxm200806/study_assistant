import { Router } from 'express'
import { getTtsHandler } from '../controllers/tts.controller'
import { rateLimit } from '../middleware/rate-limit'
import { RATE_LIMITS } from '../config/rate-limits'
import { ttsAuth } from '../middleware/tts-auth'
import { validateQuery } from '../validation/validate'
import { ttsQuerySchema } from '../validation/schemas'

const router = Router()

router.get(
  '/',
  ttsAuth,
  rateLimit({ ...RATE_LIMITS.ttsMinute, keyPrefix: 'tts-minute' }),
  rateLimit({ ...RATE_LIMITS.ttsHour, keyPrefix: 'tts-hour' }),
  validateQuery(ttsQuerySchema),
  getTtsHandler
)

export default router
