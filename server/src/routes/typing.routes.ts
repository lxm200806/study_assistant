import { Router } from 'express'
import { authMiddleware } from '../middleware/auth'
import { requirePermission } from '../middleware/entitlement'
import { idempotency } from '../middleware/idempotency'
import { PERMISSIONS } from '../entitlements/permissions'
import { validateBody, validateParams, validateQuery } from '../validation/validate'
import {
  idParamsSchema,
  typingActivityBodySchema,
  typingAnswerBodySchema,
  typingAnswerBatchBodySchema,
  typingArticleAnswerBodySchema,
  typingDueQuerySchema,
  typingHistoryQuerySchema,
  typingMarkBodySchema,
  typingQueueQuerySchema,
  typingSessionBodySchema,
  typingSummaryQuerySchema
} from '../validation/schemas'
import {
  typingActivityHandler,
  typingAnswerHandler,
  typingAnswerBatchHandler,
  typingArticleHandler,
  typingArticlesHandler,
  typingArticleAnswerHandler,
  typingDueArticlesHandler,
  typingFlushReviewsHandler,
  typingHistoryHandler,
  typingMarkHandler,
  typingQueueHandler,
  typingSessionHandler,
  typingSummaryHandler
} from '../controllers/typing.controller'

const router = Router()
const typingGate = [authMiddleware, requirePermission(PERMISSIONS.ENGLISH_TYPING)]
const articleGate = [authMiddleware, requirePermission(PERMISSIONS.ENGLISH_ARTICLE)]

router.get('/summary', ...typingGate, validateQuery(typingSummaryQuerySchema), typingSummaryHandler)
router.get('/queue', ...typingGate, validateQuery(typingQueueQuerySchema), typingQueueHandler)
router.post('/answer', ...typingGate, validateBody(typingAnswerBodySchema), typingAnswerHandler)
router.post('/answer/batch', ...typingGate, validateBody(typingAnswerBatchBodySchema), idempotency(), typingAnswerBatchHandler)
router.put('/marks', ...typingGate, validateBody(typingMarkBodySchema), typingMarkHandler)
router.post('/activity', ...typingGate, validateBody(typingActivityBodySchema), typingActivityHandler)
router.get('/history', ...typingGate, validateQuery(typingHistoryQuerySchema), typingHistoryHandler)
router.post('/sessions', ...typingGate, validateBody(typingSessionBodySchema), typingSessionHandler)
router.post('/reviews/flush', ...typingGate, typingFlushReviewsHandler)

// 用户自建词单已移除；保留既有词单的练习入口不再暴露。
// 用户自建文章已移除；只保留内置短文列表、练习与复习。
router.get('/articles', ...articleGate, typingArticlesHandler)
router.get('/articles/due', ...articleGate, validateQuery(typingDueQuerySchema), typingDueArticlesHandler)
router.post('/articles/answer', ...articleGate, validateBody(typingArticleAnswerBodySchema), typingArticleAnswerHandler)
router.get('/articles/:id', ...articleGate, validateParams(idParamsSchema), typingArticleHandler)

export default router
