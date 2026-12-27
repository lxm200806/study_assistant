import { Request, Response } from 'express'
import { createFeedback, listMyFeedback } from '../services/feedback.service'
import { notifyAdminQuiet } from '../services/admin-alert.service'
import { internalError } from '../utils/http-errors'
import type { FeedbackCreateBody } from '../validation/schemas'

export async function createFeedbackHandler(req: Request, res: Response) {
  try {
    const body = req.body as FeedbackCreateBody
    const data = await createFeedback(req.userId!, body)
    notifyAdminQuiet(
      '新用户反馈',
      [
        `分类：${data.category}`,
        `用户：${data.user?.nickname || data.user?.username || data.userId || '未知'}`,
        `联系方式：${data.contact || '未填写'}`,
        `内容：${data.content.slice(0, 200)}`
      ],
      'info'
    )
    res.status(201).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function listMyFeedbackHandler(req: Request, res: Response) {
  try {
    const data = await listMyFeedback(req.userId!)
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}
