import { Request, Response } from 'express'
import { getBooks, getBookByCode, getBookMetaByCode, getRandomWordsFromBook } from '../services/book.service'
import { getBookUnit, getBookUnits } from '../services/book-unit.service'
import { getSessionWords, getBookProgress } from '../services/coverage.service'
import { signSessionToken } from '../services/session-token'
import { getDueCount } from '../services/training.service'
import { assertBookAccess } from '../services/book-access.service'
import { getBookPreferences, updateBookPreferences } from '../services/book-preference.service'
import { assertCanPlay } from '../services/zhidou.service'
import { noteStudying } from '../services/kv.service'
import { formatBookWord } from '../utils/wordFormat'
import { countWordKinds } from '../utils/word-kind'
import { internalError } from '../utils/http-errors'
import { validatedQuery } from '../validation/validate'
import type {
  BookPreferencesBody,
  BookSessionQuery,
  DueCountQuery,
  RandomCountQuery
} from '../validation/schemas'

export async function getBooksHandler(req: Request, res: Response) {
  try {
    const books = await getBooks()
    res.status(200).json({ success: true, data: books })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getBookPreferencesHandler(req: Request, res: Response) {
  try {
    const userId = req.learnerId
    if (!userId) return res.status(409).json({ success: false, error: '请先添加学生' })
    const preferences = await getBookPreferences(userId)
    res.status(200).json({ success: true, data: preferences })
  } catch (error) {
    if ((error as Error).message === 'LEARNER_NOT_FOUND') {
      return res.status(409).json({ success: false, error: '请先添加学生' })
    }
    internalError(res, error)
  }
}

export async function updateBookPreferencesHandler(req: Request, res: Response) {
  try {
    const userId = req.learnerId
    if (!userId) return res.status(409).json({ success: false, error: '请先添加学生' })
    const body = req.body as BookPreferencesBody
    try {
      const preferences = await updateBookPreferences(userId, body)
      res.status(200).json({ success: true, data: preferences })
    } catch (error) {
      if ((error as Error).message === 'BOOK_NOT_FOUND') {
        return res.status(400).json({ success: false, error: '词书不存在', code: 'INVALID_REQUEST' })
      }
      if ((error as Error).message === 'LEARNER_NOT_FOUND') {
        return res.status(409).json({ success: false, error: '请先添加学生' })
      }
      throw error
    }
  } catch (error) {
    internalError(res, error)
  }
}

export async function getBookDetailHandler(req: Request, res: Response) {
  try {
    const { code } = req.params
    const meta = await getBookMetaByCode(code)
    if (!meta) {
      return res.status(404).json({ success: false, error: 'Book not found' })
    }

    const accessUserId = req.learnerId || req.userId
    if (!accessUserId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' })
    }
    await assertBookAccess(accessUserId, code)

    const book = await getBookByCode(code)

    if (!book) {
      return res.status(404).json({ success: false, error: 'Book not found' })
    }

    const formattedWords = book.vocabulary.map(bv => formatBookWord(bv))
    const counts = countWordKinds(formattedWords.map(word => word.word))

    res.status(200).json({
      success: true,
      data: {
        id: book.id,
        name: book.name,
        code: book.code,
        description: book.description,
        level: book.level,
        wordCount: book.wordCount,
        singleWordCount: counts.singleWordCount,
        phraseCount: counts.phraseCount,
        words: formattedWords
      }
    })
  } catch (error) {
    if ((error as Error).message === 'BOOK_LOCKED') {
      return res.status(403).json({ success: false, error: 'BOOK_LOCKED' })
    }
    internalError(res, error)
  }
}

export async function getBookUnitsHandler(req: Request, res: Response) {
  try {
    const { code } = req.params
    const accessUserId = req.learnerId || req.userId
    if (!accessUserId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' })
    }
    await assertBookAccess(accessUserId, code)

    const result = await getBookUnits(code)
    res.status(200).json({ success: true, data: result })
  } catch (error) {
    const message = (error as Error).message
    if (message === 'BOOK_LOCKED') {
      return res.status(403).json({ success: false, error: 'BOOK_LOCKED' })
    }
    if (message === 'Book not found') {
      return res.status(404).json({ success: false, error: message })
    }
    internalError(res, error)
  }
}

export async function getBookUnitHandler(req: Request, res: Response) {
  try {
    const { code, unitId } = req.params
    const accessUserId = req.learnerId || req.userId
    if (!accessUserId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' })
    }
    await assertBookAccess(accessUserId, code)

    const result = await getBookUnit(code, unitId)
    res.status(200).json({ success: true, data: result })
  } catch (error) {
    const message = (error as Error).message
    if (message === 'BOOK_LOCKED') {
      return res.status(403).json({ success: false, error: 'BOOK_LOCKED' })
    }
    if (message === 'UNIT_NOT_FOUND') {
      return res.status(404).json({ success: false, error: '单元不存在' })
    }
    if (message === 'Book not found') {
      return res.status(404).json({ success: false, error: message })
    }
    internalError(res, error)
  }
}

export async function getRandomWordsFromBookHandler(req: Request, res: Response) {
  try {
    const { code } = req.params
    const { count } = validatedQuery<RandomCountQuery>(res)
    const meta = await getBookMetaByCode(code)
    if (!meta) {
      return res.status(404).json({ success: false, error: 'Book not found' })
    }

    const accessUserId = req.learnerId || req.userId
    if (!accessUserId) {
      return res.status(401).json({ success: false, error: 'Unauthorized' })
    }
    await assertBookAccess(accessUserId, code)

    // getRandomWordsFromBook 已经按 formatBookWord 输出，不能再格式化一次，
    // 否则 display / wordClass / 例句等已经展开的字段会被丢掉。
    const words = await getRandomWordsFromBook(code, count)

    res.status(200).json({ success: true, data: words })
  } catch (error) {
    const message = (error as Error).message
    if (message === 'BOOK_LOCKED') {
      return res.status(403).json({ success: false, error: 'BOOK_LOCKED' })
    }
    if (message === 'Book not found') {
      return res.status(404).json({ success: false, error: message })
    }
    internalError(res, error)
  }
}

export async function getBookSessionHandler(req: Request, res: Response) {
  try {
    const userId = req.learnerId
    if (!userId) return res.status(409).json({ success: false, error: '请先添加学生' })
    const { code } = req.params
    const query = validatedQuery<BookSessionQuery>(res)
    const count = query.count
    const mode = query.mode
    const type = query.type
    const topic = query.topic
    const unitId = query.unit
    const excludeIds = (query.exclude || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)

    await assertBookAccess(userId, code)
    await assertCanPlay(userId)
    const extraNew = query.extraNew === '1' || query.extraNew === 'true'
    const result = await getSessionWords(userId, code, count, mode, type, topic, { unitId, excludeIds, extraNew })
    noteStudying(userId, 'english')
    // 词表凭证：完成会话时只接受本次下发过的词，防止客户端伪造 wordIds。
    const sessionToken = signSessionToken(
      userId,
      code,
      result.words.map(word => word.id)
    )
    res.status(200).json({ success: true, data: { ...result, sessionToken } })
  } catch (error) {
    const message = (error as Error).message
    if (message === 'BOOK_LOCKED') {
      return res.status(403).json({ success: false, error: '当前词书需开通会员后使用' })
    }
    if (message === 'ZHI_DOU_EMPTY') {
      return res.status(403).json({ success: false, error: '知豆用完了', code: 'ZHI_DOU_EMPTY' })
    }
    if (message === 'UNIT_REQUIRED') {
      return res.status(400).json({ success: false, error: '单元学习需指定 unit' })
    }
    if (message === 'Book not found') {
      return res.status(404).json({ success: false, error: message })
    }
    internalError(res, error)
  }
}

export async function getBookProgressHandler(req: Request, res: Response) {
  try {
    const userId = req.learnerId
    if (!userId) return res.status(409).json({ success: false, error: '请先添加学生' })
    const { code } = req.params
    const meta = await getBookMetaByCode(code)
    if (!meta) return res.status(404).json({ success: false, error: 'Book not found' })
    await assertBookAccess(userId, code)
    const progress = await getBookProgress(userId, code)
    res.status(200).json({ success: true, data: progress })
  } catch (error) {
    const message = (error as Error).message
    if (message === 'BOOK_LOCKED') {
      return res.status(403).json({ success: false, error: 'BOOK_LOCKED' })
    }
    if (message === 'Book not found') {
      return res.status(404).json({ success: false, error: message })
    }
    internalError(res, error)
  }
}

export async function getBookDueCountHandler(req: Request, res: Response) {
  try {
    const userId = req.learnerId
    if (!userId) return res.status(409).json({ success: false, error: '请先添加学生' })
    const { code } = req.params
    const meta = await getBookMetaByCode(code)
    if (!meta) return res.status(404).json({ success: false, error: 'Book not found' })
    await assertBookAccess(userId, code)
    const { type } = validatedQuery<DueCountQuery>(res)
    const counts = await getDueCount(userId, code, type)
    res.status(200).json({ success: true, data: counts })
  } catch (error) {
    const message = (error as Error).message
    if (message === 'BOOK_LOCKED') {
      return res.status(403).json({ success: false, error: 'BOOK_LOCKED' })
    }
    if (message === 'Book not found') {
      return res.status(404).json({ success: false, error: message })
    }
    internalError(res, error)
  }
}
