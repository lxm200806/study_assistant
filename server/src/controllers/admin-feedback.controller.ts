import { Request, Response } from 'express'
import { auditAdminAction } from '../services/audit.service'
import { listAdminFeedback, updateAdminFeedback } from '../services/feedback.service'
import { internalError } from '../utils/http-errors'
import { validatedParams, validatedQuery } from '../validation/validate'
import type { AdminFeedbackPatchBody, AdminFeedbackQuery, IdParams } from '../validation/schemas'

export async function listAdminFeedbackHandler(_req: Request, res: Response) {
  try {
    const query = validatedQuery<AdminFeedbackQuery>(res)
    const data = await listAdminFeedback(query)
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function patchAdminFeedbackHandler(req: Request, res: Response) {
  try {
    const { id } = validatedParams<IdParams>(res)
    const body = req.body as AdminFeedbackPatchBody
    const data = await updateAdminFeedback(id, body)
    if (!data) return res.status(404).json({ success: false, error: '反馈不存在' })
    await auditAdminAction({
      actorId: req.userId,
      action: 'feedback.update',
      target: id,
      detail: { status: body.status || null, hasNote: body.adminNote !== undefined },
      ip: req.ip
    })
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}
