import { flushPendingZhidouForUser } from '../services/account-runtime.service'
import { Request, Response } from 'express'
import { practice, practiceBatch, getReviewWords, getTrainingHistory } from '../services/training.service'
import { completeBookSession } from '../services/coverage.service'
import { getBookByCode, getBookWordIndex } from '../services/book.service'
import { assertBookAccess } from '../services/book-access.service'
import { verifySessionToken } from '../services/session-token'
import { studyUserId } from '../middleware/auth'
import { internalError } from '../utils/http-errors'
import { chargeZhidou } from '../services/zhidou.service'
import { noteStudying } from '../services/kv.service'
import { validatedQuery } from '../validation/validate'
import type { HistoryQuery, PracticeBatchBody, ReviewQuery } from '../validation/schemas'

const MAX_SESSION_WORDS = 200

function studyOrReply(req: Request, res: Response) {
  try {
    return studyUserId(req)
  } catch (error) {
    res.status(409).json({ success: false, error: (error as Error).message })
    return null
  }
}

export async function practiceHandler(req: Request, res: Response) {
  try {
    const userId = studyOrReply(req, res)
    if (!userId) return
    const { wordId, type, isCorrect, familiar } = req.body

    if (!wordId || !type || typeof isCorrect !== 'boolean') {
      return res.status(400).json({ success: false, error: 'Invalid request body' })
    }

    const result = await practice(userId, {
      wordId,
      type,
      isCorrect,
      ...(typeof familiar === 'boolean' ? { familiar } : {})
    })
    noteStudying(userId, 'english')
    const zhidou = type === 'reading' && !isCorrect
      ? await chargeZhidou(userId, { kind: 'recognition', wordId, wrong: true })
      : null
    res.status(200).json({ success: true, data: { ...result, zhidou } })
  } catch (error) {
    internalError(res, error)
  }
}

export async function practiceBatchHandler(req: Request, res: Response) {
  try {
    const userId = studyOrReply(req, res)
    if (!userId) return
    const items = (req.body as PracticeBatchBody).items
    const results = await practiceBatch(userId, items)
    noteStudying(userId, 'english')
    const wrongReading = items.filter(
      (item): item is { type: 'reading'; wordId: string; isCorrect: boolean } =>
        typeof item === 'object' && item !== null &&
        (item as { type?: unknown }).type === 'reading' &&
        (item as { isCorrect?: unknown }).isCorrect === false &&
        typeof (item as { wordId?: unknown }).wordId === 'string'
    )
    const zhidou = []
    for (const item of wrongReading) {
      zhidou.push(await chargeZhidou(userId, { kind: 'recognition', wordId: item.wordId, wrong: true }))
    }
    res.status(200).json({ success: true, data: { results, zhidou } })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getReviewHandler(req: Request, res: Response) {
  try {
    const userId = studyOrReply(req, res)
    if (!userId) return
    const { type, bookCode, limit } = validatedQuery<ReviewQuery>(res)

    if (bookCode) {
      await assertBookAccess(userId, bookCode)
    }

    const words = await getReviewWords(userId, { type, bookCode, limit })
    res.status(200).json({ success: true, data: words })
  } catch (error) {
    const message = (error as Error).message
    if (message === 'BOOK_LOCKED') {
      return res.status(403).json({ success: false, error: 'BOOK_LOCKED' })
    }
    internalError(res, error)
  }
}

export async function getHistoryHandler(req: Request, res: Response) {
  try {
    const userId = studyOrReply(req, res)
    if (!userId) return
    const { page, limit } = validatedQuery<HistoryQuery>(res)

    const history = await getTrainingHistory(userId, page, limit)
    res.status(200).json({ success: true, data: history })
  } catch (error) {
    internalError(res, error)
  }
}

export async function completeSessionHandler(req: Request, res: Response) {
  try {
    const userId = studyOrReply(req, res)
    if (!userId) return
    const { bookCode, wordIds, sessionToken, sessionTokens } = req.body as {
      bookCode?: string
      wordIds?: string[]
      sessionToken?: string
      sessionTokens?: string[]
    }

    if (!bookCode || !Array.isArray(wordIds)) {
      return res.status(400).json({ success: false, error: 'bookCode and wordIds are required' })
    }

    const uniqueWordIds = [
      ...new Set(
        wordIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      )
    ]
    if (uniqueWordIds.length === 0) {
      return res.status(400).json({ success: false, error: 'wordIds is empty' })
    }
    if (uniqueWordIds.length > MAX_SESSION_WORDS) {
      return res.status(400).json({
        success: false,
        error: `wordIds exceeds the ${MAX_SESSION_WORDS} limit`
      })
    }

    // 只接受取词接口签发的词表凭证，防止伪造 wordIds 直接把整本书标记为已学。
    const rawTokens = [
      ...(Array.isArray(sessionTokens) ? sessionTokens : []),
      ...(typeof sessionToken === 'string' ? [sessionToken] : [])
    ].filter((token): token is string => typeof token === 'string' && token.length > 0)
    if (rawTokens.length === 0) {
      return res.status(400).json({ success: false, error: 'sessionToken is required' })
    }
    if (rawTokens.length > 50) {
      return res.status(400).json({ success: false, error: 'too many sessionTokens' })
    }

    const code = bookCode.trim()
    const tokenWordIds = new Set<string>()
    for (const token of rawTokens) {
      let payload
      try {
        payload = verifySessionToken(token)
      } catch (error) {
        return res.status(400).json({ success: false, error: (error as Error).message })
      }
      if (payload.learnerId !== userId) {
        return res.status(403).json({ success: false, error: 'session token belongs to another learner' })
      }
      if (payload.bookCode !== code) {
        return res.status(400).json({ success: false, error: 'session token does not match this book' })
      }
      for (const id of payload.wordIds) tokenWordIds.add(id)
    }

    const outsideSession = uniqueWordIds.filter(id => !tokenWordIds.has(id))
    if (outsideSession.length > 0) {
      return res.status(400).json({
        success: false,
        error: 'wordIds are not part of an active session'
      })
    }

    await assertBookAccess(userId, code)
    // 词书已带词表缓存在进程内，不再每次交卷回库查 Book / BookVocabulary。
    const book = await getBookByCode(code)
    if (!book) {
      return res.status(404).json({ success: false, error: 'Book not found' })
    }
    const { byId } = getBookWordIndex(book)
    if (uniqueWordIds.some(id => !byId.has(id))) {
      return res.status(400).json({
        success: false,
        error: 'wordIds contain words outside this book'
      })
    }

    const result = await completeBookSession(userId, code, uniqueWordIds)
    // 交卷即结算点：把本轮缓存在内存里的答错扣豆一次落库（失败留给下次/定时任务重试）。
    await flushPendingZhidouForUser(userId)
    res.status(200).json({ success: true, data: result, newlyCovered: result.newlyCovered })
  } catch (error) {
    const message = (error as Error).message
    if (message === 'BOOK_LOCKED') {
      return res.status(403).json({ success: false, error: 'BOOK_LOCKED' })
    }
    internalError(res, error)
  }
}
