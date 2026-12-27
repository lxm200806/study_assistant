import { Request, Response } from 'express'
import { GRADED_READINGS } from '../data/graded-readings'
import { analyzeReading } from '../services/reading.service'
import { noteStudying } from '../services/kv.service'
import { internalError } from '../utils/http-errors'
import type { ReadingAnalyzeBody } from '../validation/schemas'

export function readingPassagesHandler(_req: Request, res: Response) {
  res.status(200).json({ success: true, data: GRADED_READINGS })
}

/** 粘贴的文章只用于这一次分析，不保存。 */
export async function readingAnalyzeHandler(req: Request, res: Response) {
  try {
    const learnerId = req.learnerId
    if (!learnerId || !req.userId) return res.status(409).json({ success: false, error: '请先添加学生' })
    const { text } = req.body as ReadingAnalyzeBody
    const data = await analyzeReading(req.userId, learnerId, text)
    noteStudying(learnerId, 'english')
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}
