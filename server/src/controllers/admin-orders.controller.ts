import { Request, Response } from 'express'
import { getAdminOrder, listAdminOrders } from '../services/admin-orders.service'
import { internalError } from '../utils/http-errors'
import { validatedParams, validatedQuery } from '../validation/validate'
import type { AdminOrderListQuery, PaymentOrderParams } from '../validation/schemas'

export async function listAdminOrdersHandler(_req: Request, res: Response) {
  try {
    const query = validatedQuery<AdminOrderListQuery>(res)
    const data = await listAdminOrders(query)
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getAdminOrderHandler(_req: Request, res: Response) {
  try {
    const { id } = validatedParams<PaymentOrderParams>(res)
    const data = await getAdminOrder(id)
    if (!data) return res.status(404).json({ success: false, error: '订单不存在' })
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}
