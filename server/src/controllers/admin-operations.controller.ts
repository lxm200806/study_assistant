import { Request, Response } from 'express'
import { listAdminPermissionCatalog, listAdminSubscriptions } from '../services/admin-operations.service'
import { notifyAdmin } from '../services/admin-alert.service'
import { internalError } from '../utils/http-errors'
import { validatedQuery } from '../validation/validate'
import type { AdminSubscriptionQuery } from '../validation/schemas'

export async function listPermissionsHandler(_req: Request, res: Response) {
  try {
    res.status(200).json({ success: true, data: listAdminPermissionCatalog() })
  } catch (error) {
    internalError(res, error)
  }
}

export async function listSubscriptionsHandler(_req: Request, res: Response) {
  try {
    const query = validatedQuery<AdminSubscriptionQuery>(res)
    const data = await listAdminSubscriptions(query)
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function testAlertHandler(req: Request, res: Response) {
  try {
    const channels = await notifyAdmin(
      '管理后台测试通知',
      ['这是一条来自知语管理后台的测试消息。', `操作人：${req.userId || '未知'}`],
      'info'
    )
    res.status(200).json({
      success: true,
      data: {
        channels,
        sent: channels.wecom || channels.dingtalk || channels.webhook
      }
    })
  } catch (error) {
    internalError(res, error)
  }
}
