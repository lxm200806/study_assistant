import express from 'express'
import { addStudyDurationHandler, getDailyStatsHandler, getStudyHistoryHandler, getWeeklyReportHandler } from '../controllers/daily.controller'
import { authMiddleware } from '../middleware/auth'
import { requirePermission } from '../middleware/entitlement'
import { PERMISSIONS } from '../entitlements/permissions'
import { validateBody } from '../validation/validate'
import { studyDurationBodySchema } from '../validation/schemas'

const router = express.Router()

router.get('/daily', authMiddleware, getDailyStatsHandler)
router.get('/history', authMiddleware, getStudyHistoryHandler)
router.post('/duration', authMiddleware, validateBody(studyDurationBodySchema), addStudyDurationHandler)
router.get(
  '/weekly-report',
  authMiddleware,
  requirePermission(PERMISSIONS.STATS_WEEKLY),
  getWeeklyReportHandler
)

export default router
