import { Request, Response } from 'express'
import { getAdminDashboard } from '../services/admin-dashboard.service'
import { internalError } from '../utils/http-errors'
import { validatedQuery } from '../validation/validate'
import type { AdminDashboardQuery } from '../validation/schemas'

export async function getAdminDashboardHandler(_req: Request, res: Response) {
  try {
    const { days } = validatedQuery<AdminDashboardQuery>(res)
    const data = await getAdminDashboard(days)
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}
