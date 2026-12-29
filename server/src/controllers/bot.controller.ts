import { Request, Response } from 'express'
import { getBotControl, saveBotStatus } from '../services/bot-control.service'
import { internalError } from '../utils/http-errors'
import type { BotStatusBody } from '../validation/schemas'

/** 机器人轮询控制项（X-Bot-Token 鉴权，见 routes/bot.routes.ts）。 */
export async function getBotControlHandler(_req: Request, res: Response) {
  try {
    const control = await getBotControl()
    res.set('Cache-Control', 'no-store')
    res.status(200).json({ success: true, data: control })
  } catch (error) {
    internalError(res, error)
  }
}

/** 机器人上报心跳快照。 */
export async function postBotStatusHandler(req: Request, res: Response) {
  try {
    const status = await saveBotStatus(req.body as BotStatusBody)
    res.set('Cache-Control', 'no-store')
    res.status(200).json({ success: true, data: { saved: true, at: status.at } })
  } catch (error) {
    internalError(res, error)
  }
}
