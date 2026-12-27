import { Request, Response } from 'express'
import { addDailyStudyDuration, getDailyStats, getStudyHistory } from '../services/daily-study.service'
import { getWeeklyReport } from '../services/weekly-report.service'
import { validatedQuery } from '../validation/validate'
import type { WeeklyReportQuery } from '../validation/schemas'
import { internalError } from '../utils/http-errors'

export async function getDailyStatsHandler(req: Request, res: Response) {
  try {
    const userId = req.learnerId
    if (!userId) return res.status(409).json({ success: false, error: '请先添加学生' })
    const data = await getDailyStats(userId)
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function addStudyDurationHandler(req: Request, res: Response) {
  try {
    const userId = req.learnerId
    if (!userId) return res.status(409).json({ success: false, error: '请先添加学生' })
    const durationMs = Number(req.body?.durationMs)
    await addDailyStudyDuration(userId, durationMs)
    res.status(200).json({ success: true })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getStudyHistoryHandler(req: Request, res: Response) {
  try {
    const userId = req.learnerId
    if (!userId) return res.status(409).json({ success: false, error: '请先添加学生' })
    const raw = Number(req.query.days)
    const days = Number.isFinite(raw) ? raw : 30
    const data = await getStudyHistory(userId, days)
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getWeeklyReportHandler(req: Request, res: Response) {
  try {
    const userId = req.learnerId
    if (!userId) return res.status(409).json({ success: false, error: '请先添加学生' })
    const data = await getWeeklyReport(userId, validatedQuery<WeeklyReportQuery>(res).week)
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}
