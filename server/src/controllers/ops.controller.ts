import { Request, Response } from 'express'
import { getOpsBoard, getOpsLive } from '../services/ops-status.service'
import { internalError } from '../utils/http-errors'

export async function getOpsLiveHandler(_req: Request, res: Response) {
  try {
    const data = await getOpsLive()
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getOpsBoardHandler(_req: Request, res: Response) {
  try {
    const data = await getOpsBoard()
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}
