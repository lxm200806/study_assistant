import { Router } from 'express'
import { authMiddleware, studyUserId } from '../middleware/auth'
import { getZhidouStatus, listZhidouLedger } from '../services/zhidou.service'

const router = Router()

router.get('/ledger', authMiddleware, async (req, res, next) => {
  try {
    const learnerId = studyUserId(req)
    const data = await listZhidouLedger(learnerId)
    res.status(200).json({ success: true, data })
  } catch (error) {
    const message = (error as Error).message
    if (message === '请先添加学生') {
      return res.status(409).json({ success: false, error: message })
    }
    next(error)
  }
})

router.get('/', authMiddleware, async (req, res, next) => {
  try {
    const learnerId = studyUserId(req)
    const data = await getZhidouStatus(learnerId)
    res.status(200).json({ success: true, data })
  } catch (error) {
    const message = (error as Error).message
    if (message === '请先添加学生') {
      return res.status(409).json({ success: false, error: message })
    }
    next(error)
  }
})

export default router
