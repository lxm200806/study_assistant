import { NextFunction, Request, Response } from 'express'
import { studyUserId } from '../middleware/auth'
import { getScreenQueue, submitScreenAnswer, submitScreenAnswerBatch } from '../services/screen.service'
import { noteStudying } from '../services/kv.service'
import { validatedQuery } from '../validation/validate'
import type { ScreeningAnswerBody, ScreeningQueueQuery } from '../validation/schemas'

function sendScreenError(res: Response, error: unknown) {
  const message = (error as Error).message
  if (message === 'BOOK_LOCKED') {
    return res.status(403).json({ success: false, error: '当前词书需开通会员后使用', code: 'BOOK_LOCKED' })
  }
  if (message === 'ZHI_DOU_EMPTY') {
    return res.status(403).json({ success: false, error: '知豆用完了', code: 'ZHI_DOU_EMPTY' })
  }
  if (message === 'Book not found' || message === 'WORD_NOT_FOUND') {
    return res.status(404).json({ success: false, error: '没有找到内容', code: 'NOT_FOUND' })
  }
  return null
}

export async function screeningQueueHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const learnerId = studyUserId(req)
    const query = validatedQuery<ScreeningQueueQuery>(res)
    const data = await getScreenQueue(learnerId, query.bookCode, query.skill, query.count)
    noteStudying(learnerId, query.skill === 'typing' ? 'typing' : 'english')
    res.status(200).json({ success: true, data })
  } catch (error) {
    if (!sendScreenError(res, error)) next(error)
  }
}

export async function screeningAnswerHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const learnerId = studyUserId(req)
    const body = req.body as ScreeningAnswerBody
    const data = await submitScreenAnswer(learnerId, body)
    noteStudying(learnerId, body.skill === 'typing' ? 'typing' : 'english')
    res.status(200).json({ success: true, data })
  } catch (error) {
    if (!sendScreenError(res, error)) next(error)
  }
}

export async function screeningAnswerBatchHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const learnerId = studyUserId(req)
    const data = await submitScreenAnswerBatch(learnerId, req.body.items)
    noteStudying(learnerId, req.body.items[0]?.skill === 'typing' ? 'typing' : 'english')
    res.status(200).json({ success: true, data: { results: data } })
  } catch (error) {
    if (!sendScreenError(res, error)) next(error)
  }
}
