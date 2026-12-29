import { Request, Response } from 'express'
import { auditAdminAction } from '../services/audit.service'
import {
  dateKeyInTimezone,
  getBotControl,
  getBotStatus,
  isBotStatusOnline,
  updateBotControl,
  type BotControlPatch
} from '../services/bot-control.service'
import { internalError } from '../utils/http-errors'
import type { AdminBotControlBody } from '../validation/schemas'

/** 管理后台读取学习机器人控制项 + 最新心跳。 */
export async function getAdminBotHandler(_req: Request, res: Response) {
  try {
    const now = Date.now()
    const [control, status] = await Promise.all([getBotControl(), getBotStatus()])
    res.set('Cache-Control', 'no-store')
    res.status(200).json({
      success: true,
      data: {
        control,
        status,
        online: isBotStatusOnline(status, now),
        staleDate: status ? status.dateKey !== dateKeyInTimezone(status.tz, now) : false,
        serverTime: new Date(now).toISOString()
      }
    })
  } catch (error) {
    internalError(res, error)
  }
}

/** 管理后台修改学习机器人控制项（只带要改的字段）。 */
export async function putAdminBotControlHandler(req: Request, res: Response) {
  try {
    const body = req.body as AdminBotControlBody
    const patch: BotControlPatch = {}
    if (body.paused !== undefined) patch.paused = body.paused
    if (body.concurrency !== undefined) patch.concurrency = body.concurrency
    if (body.plan !== undefined) patch.plan = body.plan
    if (body.pausedAccounts !== undefined) patch.pausedAccounts = body.pausedAccounts
    const control = await updateBotControl(patch)
    await auditAdminAction({
      actorId: req.userId,
      action: 'bot.control.update',
      target: 'bot',
      detail: { ...body },
      ip: req.ip
    })
    res.status(200).json({ success: true, data: control })
  } catch (error) {
    internalError(res, error)
  }
}
