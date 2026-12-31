import { flushPendingZhidouForUser } from '../services/account-runtime.service'
import { Request, Response } from 'express'
import { studyUserId } from '../middleware/auth'
import { signSessionToken } from '../services/session-token'
import { parseTypingMode } from '../services/typing-logic'
import { internalError } from '../utils/http-errors'
import { validatedQuery } from '../validation/validate'
import type { TypingDueQuery, TypingHistoryQuery, TypingQueueQuery, TypingSummaryQuery } from '../validation/schemas'
import {
  getDueArticleSentences,
  getArticle,
  listArticles,
  submitSentenceAnswer
} from '../services/typing-article.service'
import {
  getTypingHistory,
  getTypingQueue,
  getTypingSummary,
  recordTypingActivity,
  recordTypingSession,
  submitTypingAnswer,
  submitTypingAnswerBatch,
  updateTypingMark
} from '../services/typing.service'
import { settlePendingDailyReviews } from '../services/daily-review.service'
import { noteStudying } from '../services/kv.service'

function studyOrReply(req: Request, res: Response) {
  try {
    return studyUserId(req)
  } catch (error) {
    res.status(409).json({ success: false, error: (error as Error).message })
    return null
  }
}

function sendTypingError(res: Response, error: unknown) {
  const message = (error as Error).message
  if (message === 'BOOK_LOCKED') {
    return res.status(403).json({ success: false, error: '当前词书需开通会员后使用' })
  }
  if (message === 'ZHI_DOU_EMPTY') {
    return res.status(403).json({ success: false, error: '知豆用完了', code: 'ZHI_DOU_EMPTY' })
  }
  if (message === 'Book not found' || message === 'NOT_FOUND') {
    return res.status(404).json({ success: false, error: '没有找到内容' })
  }
  if (message === 'WORD_NOT_FOUND') {
    return res.status(404).json({ success: false, error: '单词不存在' })
  }
  if (message === 'BOOK_REQUIRED' || message === 'BAD_INPUT') {
    return res.status(400).json({ success: false, error: '请检查练习内容' })
  }
  return internalError(res, error)
}

export async function typingSummaryHandler(req: Request, res: Response) {
  try {
    const learnerId = studyOrReply(req, res)
    if (!learnerId) return
    const { bookCode, mode } = validatedQuery<TypingSummaryQuery>(res)
    const data = await getTypingSummary(learnerId, bookCode, mode)
    res.status(200).json({ success: true, data })
  } catch (error) {
    sendTypingError(res, error)
  }
}

export async function typingQueueHandler(req: Request, res: Response) {
  try {
    const learnerId = studyOrReply(req, res)
    if (!learnerId) return
    const query = validatedQuery<TypingQueueQuery>(res)
    const data = await getTypingQueue(learnerId, {
      bookCode: query.bookCode,
      source: query.source,
      mode: query.mode,
      count: query.count,
      includeMastered: query.includeMastered === '1' || query.includeMastered === 'true',
      allBooks: query.allBooks === '1' || query.allBooks === 'true',
      extraNew: query.extraNew === '1' || query.extraNew === 'true',
      wordIds: (query.wordIds || '').split(',').map(id => id.trim()).filter(Boolean)
    })
    // 按书取词时同样签发词表凭证，拼读练习结束会用它完成词汇会话。
    const sessionToken =
      data.scopedToBook && data.bookCode && data.words.length
        ? signSessionToken(
            learnerId,
            data.bookCode,
            data.words.map(word => word.id)
          )
        : undefined
    noteStudying(learnerId, 'typing')
    res.status(200).json({ success: true, data: { ...data, sessionToken } })
  } catch (error) {
    sendTypingError(res, error)
  }
}

export async function typingAnswerHandler(req: Request, res: Response) {
  try {
    const learnerId = studyOrReply(req, res)
    if (!learnerId) return
    const { wordId, isCorrect, mode: rawMode } = req.body as { wordId?: string; isCorrect?: boolean; mode?: string }
    const mode = parseTypingMode(rawMode)
    if (!wordId || typeof isCorrect !== 'boolean' || !mode) {
      return res.status(400).json({ success: false, error: 'Invalid request body' })
    }
    const data = await submitTypingAnswer(learnerId, wordId, isCorrect, mode)
    noteStudying(learnerId, 'typing')
    res.status(200).json({ success: true, data })
  } catch (error) {
    sendTypingError(res, error)
  }
}

export async function typingAnswerBatchHandler(req: Request, res: Response) {
  try {
    const learnerId = studyOrReply(req, res)
    if (!learnerId) return
    const data = await submitTypingAnswerBatch(learnerId, req.body.items)
    noteStudying(learnerId, 'typing')
    res.status(200).json({ success: true, data: { results: data } })
  } catch (error) {
    sendTypingError(res, error)
  }
}

export async function typingMarkHandler(req: Request, res: Response) {
  try {
    const learnerId = studyOrReply(req, res)
    if (!learnerId) return
    const { wordId, favorite, skipMastered } = req.body as {
      wordId?: string
      favorite?: boolean
      skipMastered?: boolean
    }
    if (!wordId || (favorite !== undefined && typeof favorite !== 'boolean') || (skipMastered !== undefined && typeof skipMastered !== 'boolean')) {
      return res.status(400).json({ success: false, error: 'Invalid request body' })
    }
    const data = await updateTypingMark(learnerId, wordId, { favorite, skipMastered })
    res.status(200).json({ success: true, data })
  } catch (error) {
    sendTypingError(res, error)
  }
}

export async function typingActivityHandler(req: Request, res: Response) {
  try {
    const learnerId = studyOrReply(req, res)
    if (!learnerId) return
    const count = Number((req.body as { count?: number }).count)
    if (!Number.isFinite(count)) {
      return res.status(400).json({ success: false, error: 'Invalid request body' })
    }
    const data = await recordTypingActivity(learnerId, count)
    res.status(200).json({ success: true, data })
  } catch (error) {
    sendTypingError(res, error)
  }
}

export async function typingArticlesHandler(req: Request, res: Response) {
  try {
    const learnerId = studyOrReply(req, res)
    if (!learnerId) return
    const data = await listArticles(learnerId)
    res.status(200).json({ success: true, data })
  } catch (error) {
    sendTypingError(res, error)
  }
}

export async function typingArticleHandler(req: Request, res: Response) {
  try {
    const learnerId = studyOrReply(req, res)
    if (!learnerId) return
    const data = await getArticle(learnerId, req.params.id)
    res.status(200).json({ success: true, data })
  } catch (error) {
    sendTypingError(res, error)
  }
}

export async function typingDueArticlesHandler(req: Request, res: Response) {
  try {
    const learnerId = studyOrReply(req, res)
    if (!learnerId) return
    const { count } = validatedQuery<TypingDueQuery>(res)
    const data = await getDueArticleSentences(learnerId, count)
    noteStudying(learnerId, 'typing')
    res.status(200).json({ success: true, data })
  } catch (error) {
    sendTypingError(res, error)
  }
}

export async function typingHistoryHandler(req: Request, res: Response) {
  try {
    const learnerId = studyOrReply(req, res)
    if (!learnerId) return
    const { end, days } = validatedQuery<TypingHistoryQuery>(res)
    const data = await getTypingHistory(learnerId, end, days)
    res.status(200).json({ success: true, data })
  } catch (error) {
    sendTypingError(res, error)
  }
}

export async function typingSessionHandler(req: Request, res: Response) {
  try {
    const learnerId = studyOrReply(req, res)
    if (!learnerId) return
    const data = await recordTypingSession(learnerId, req.body || {})
    res.status(201).json({ success: true, data })
  } catch (error) {
    sendTypingError(res, error)
  }
}

export async function typingFlushReviewsHandler(req: Request, res: Response) {
  try {
    const learnerId = studyOrReply(req, res)
    if (!learnerId) return
    // 独立于取词惰性结算计数；最多尝试两次，冲突留给后续结算。
    const settled = await settlePendingDailyReviews(learnerId, {
      skill: 'typing',
      includeToday: true,
      settleOnlyFinished: true,
      maxTxAttempts: 2
    }, 'typing_flush')
    // 拼读一圈结束的结算点：把缓存在内存里的答错扣豆落库。
    await flushPendingZhidouForUser(learnerId)
    res.status(200).json({ success: true, data: { settled } })
  } catch (error) {
    sendTypingError(res, error)
  }
}

export async function typingArticleAnswerHandler(req: Request, res: Response) {
  try {
    const learnerId = studyOrReply(req, res)
    if (!learnerId) return
    const { articleKey, sentenceIndex, isCorrect, linear } = req.body as {
      articleKey?: string
      sentenceIndex?: number
      isCorrect?: boolean
      linear?: boolean
    }
    if (!articleKey || typeof sentenceIndex !== 'number' || typeof isCorrect !== 'boolean') {
      return res.status(400).json({ success: false, error: 'Invalid request body' })
    }
    const data = await submitSentenceAnswer(learnerId, articleKey, sentenceIndex, isCorrect, linear === true)
    noteStudying(learnerId, 'typing')
    res.status(200).json({ success: true, data })
  } catch (error) {
    sendTypingError(res, error)
  }
}
