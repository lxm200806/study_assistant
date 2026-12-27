import { Request, Response } from 'express'
import { getContentOverview, listContentBooks } from '../services/admin-content.service'
import { internalError } from '../utils/http-errors'

export async function getContentOverviewHandler(_req: Request, res: Response) {
  try {
    const data = await getContentOverview()
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function listContentBooksHandler(_req: Request, res: Response) {
  try {
    const data = await listContentBooks()
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}
