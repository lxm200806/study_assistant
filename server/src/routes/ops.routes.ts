import { Router } from 'express'
import { getOpsLiveHandler } from '../controllers/ops.controller'
import { rateLimit } from '../middleware/rate-limit'

const router = Router()

const liveLimit = rateLimit({ windowMs: 60_000, max: 60, keyPrefix: 'ops-live' })

router.get('/live', liveLimit, getOpsLiveHandler)

export default router
