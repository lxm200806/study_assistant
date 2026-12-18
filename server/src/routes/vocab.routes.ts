import { Router } from 'express'
import {
  getVocabularyListHandler,
  getVocabularyDetailHandler,
  getRandomWordsHandler,
  getStatsHandler,
  getWordScoresHandler,
  getWordEnrichmentHandler
} from '../controllers/vocabulary.controller'
import { getBookMapHandler, getBookMapPageHandler, getGlobalMapHandler, getMineMapHandler } from '../controllers/stats.controller'
import { authMiddleware } from '../middleware/auth'
import { validateParams, validateQuery } from '../validation/validate'
import {
  bookMapPageQuerySchema,
  bookMapQuerySchema,
  globalMapQuerySchema,
  idParamsSchema,
  randomCountQuerySchema,
  vocabListQuerySchema,
  wordScoresQuerySchema
} from '../validation/schemas'

const router = Router()

// ── Fixed routes (must come before catch-all /:id) ──
router.get('/', authMiddleware, validateQuery(vocabListQuerySchema), getVocabularyListHandler)
router.get('/random', authMiddleware, validateQuery(randomCountQuerySchema), getRandomWordsHandler)
router.get('/stats', authMiddleware, getStatsHandler)
router.get('/scores', authMiddleware, validateQuery(wordScoresQuerySchema), getWordScoresHandler)
router.get('/enrichment/:word', authMiddleware, getWordEnrichmentHandler)
router.get('/maps/book/:code/page', authMiddleware, validateQuery(bookMapPageQuerySchema), getBookMapPageHandler)
router.get('/maps/book/:code', authMiddleware, validateQuery(bookMapQuerySchema), getBookMapHandler)
router.get('/maps/mine', authMiddleware, getMineMapHandler)
router.get('/maps/global', authMiddleware, validateQuery(globalMapQuerySchema), getGlobalMapHandler)

// ── Catch-all: vocabulary detail by ID (must be LAST) ──
router.get('/:id', authMiddleware, validateParams(idParamsSchema), getVocabularyDetailHandler)

export default router
