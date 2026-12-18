import express from 'express'
import {
  getBooksHandler,
  getBookPreferencesHandler,
  updateBookPreferencesHandler,
  getBookDetailHandler,
  getBookUnitHandler,
  getBookUnitsHandler,
  getRandomWordsFromBookHandler,
  getBookSessionHandler,
  getBookProgressHandler,
  getBookDueCountHandler
} from '../controllers/book.controller'
import { authMiddleware } from '../middleware/auth'
import { validateBody, validateParams, validateQuery } from '../validation/validate'
import {
  bookCodeParamsSchema,
  bookPreferencesBodySchema,
  bookSessionQuerySchema,
  bookUnitParamsSchema,
  dueCountQuerySchema,
  randomCountQuerySchema
} from '../validation/schemas'

const router = express.Router()

router.get('/', getBooksHandler)
router.get('/preferences', authMiddleware, getBookPreferencesHandler)
router.put('/preferences', authMiddleware, validateBody(bookPreferencesBodySchema), updateBookPreferencesHandler)
router.get('/:code/due-count', authMiddleware, validateParams(bookCodeParamsSchema), validateQuery(dueCountQuerySchema), getBookDueCountHandler)
router.get('/:code/progress', authMiddleware, validateParams(bookCodeParamsSchema), getBookProgressHandler)
router.get('/:code/session', authMiddleware, validateParams(bookCodeParamsSchema), validateQuery(bookSessionQuerySchema), getBookSessionHandler)
router.get('/:code/random', authMiddleware, validateParams(bookCodeParamsSchema), validateQuery(randomCountQuerySchema), getRandomWordsFromBookHandler)
router.get('/:code/units', authMiddleware, validateParams(bookCodeParamsSchema), getBookUnitsHandler)
router.get('/:code/units/:unitId', authMiddleware, validateParams(bookUnitParamsSchema), getBookUnitHandler)
router.get('/:code', authMiddleware, validateParams(bookCodeParamsSchema), getBookDetailHandler)

export default router
