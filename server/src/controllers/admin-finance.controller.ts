import { Request, Response } from 'express'
import { getFinanceReconciliation, verifyWechatBill } from '../services/admin-finance.service'
import {
  exportOrdersCsv,
  exportRevenueCsv,
  exportUsersCsv
} from '../services/admin-export.service'
import { auditAdminAction } from '../services/audit.service'
import { internalError } from '../utils/http-errors'
import { validatedQuery } from '../validation/validate'
import type {
  AdminExportRevenueQuery,
  AdminFinanceQuery,
  AdminOrderListQuery,
  AdminUserListQuery,
  AdminWechatBillBody
} from '../validation/schemas'

function sendCsv(res: Response, filename: string, content: string) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`)
  res.status(200).send(content)
}

export async function getReconciliationHandler(_req: Request, res: Response) {
  try {
    const query = validatedQuery<AdminFinanceQuery>(res)
    const data = await getFinanceReconciliation(query)
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function verifyWechatBillHandler(req: Request, res: Response) {
  try {
    const body = req.body as AdminWechatBillBody
    const data = await verifyWechatBill({
      filename: body.filename,
      kind: body.kind,
      content: body.content
    })
    await auditAdminAction({
      actorId: req.userId,
      action: 'finance.wechat_bill.verify',
      target: body.filename || 'wechat-bill',
      detail: {
        kind: data.kind,
        total: data.total,
        matched: data.matched,
        mismatched: data.mismatched,
        notFound: data.notFound
      },
      ip: req.ip
    })
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function exportOrdersHandler(_req: Request, res: Response) {
  try {
    const query = validatedQuery<AdminOrderListQuery>(res)
    const data = await exportOrdersCsv(query)
    await auditAdminAction({
      actorId: _req.userId,
      action: 'export.orders',
      target: data.filename,
      detail: { count: data.count, q: query.q, status: query.status || null, sort: query.sort },
      ip: _req.ip
    })
    sendCsv(res, data.filename, data.content)
  } catch (error) {
    internalError(res, error)
  }
}

export async function exportUsersHandler(_req: Request, res: Response) {
  try {
    const query = validatedQuery<AdminUserListQuery>(res)
    const data = await exportUsersCsv(query)
    await auditAdminAction({
      actorId: _req.userId,
      action: 'export.users',
      target: data.filename,
      detail: { count: data.count, q: query.q, sort: query.sort },
      ip: _req.ip
    })
    sendCsv(res, data.filename, data.content)
  } catch (error) {
    internalError(res, error)
  }
}

export async function exportRevenueHandler(_req: Request, res: Response) {
  try {
    const query = validatedQuery<AdminExportRevenueQuery>(res)
    const data = await exportRevenueCsv(query.days)
    await auditAdminAction({
      actorId: _req.userId,
      action: 'export.revenue',
      target: data.filename,
      detail: { days: query.days, rows: data.count },
      ip: _req.ip
    })
    sendCsv(res, data.filename, data.content)
  } catch (error) {
    internalError(res, error)
  }
}
