import { Request, Response } from 'express'
import { getMissingMeaningSummary, getMissingMeaningWords } from '../services/admin.service'
import { auditAdminAction, listAdminAudit } from '../services/audit.service'
import { addCredits, getEntitlements, grantPermissions, revokePermissions } from '../entitlements/entitlement.service'
import { PERMISSIONS_CATALOG } from '../entitlements/permissions'
import prisma from '../prisma/client'
import { clearBillingPlansCache, refundPaymentOrder, syncPaymentRefund } from '../services/billing.service'
import { verifyAdminSensitiveAction } from '../services/admin-verify.service'
import { notifyAdminQuiet } from '../services/admin-alert.service'
import { startOfToday } from '../utils/date-key'
import { internalError } from '../utils/http-errors'
import { validatedParams, validatedQuery } from '../validation/validate'
import type {
  AdminAccountQuery,
  AdminAuditQuery,
  AdminGrantCreditsBody,
  AdminGrantEntitlementBody,
  AdminMissingWordsQuery,
  AdminPlanPatchBody,
  AdminRefundOrderBody,
  AdminRevokeEntitlementBody,
  IdParams,
  PaymentOrderParams,
  PlanCodeParams
} from '../validation/schemas'

const PERMISSION_KEYS = new Set<string>(
  PERMISSIONS_CATALOG.map(permission => permission.key)
)

async function resolveAccount(input: { accountId?: string; username?: string }) {
  if (input.accountId) {
    return prisma.user.findUnique({
      where: { id: input.accountId },
      select: { id: true, username: true }
    })
  }
  return prisma.user.findUnique({
    where: { username: String(input.username || '') },
    select: { id: true, username: true }
  })
}

export async function getMissingSummaryHandler(req: Request, res: Response) {
  try {
    const data = await getMissingMeaningSummary()
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getAuditHandler(req: Request, res: Response) {
  try {
    const query = validatedQuery<AdminAuditQuery>(res)
    const data = await listAdminAudit(query)
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getMissingWordsHandler(req: Request, res: Response) {
  try {
    const { bookCode, page, limit, issueType } =
      validatedQuery<AdminMissingWordsQuery>(res)

    const data = await getMissingMeaningWords(bookCode, page, limit, issueType)
    res.status(200).json({ success: true, data })
  } catch (error) {
    const message = (error as Error).message
    if (message === 'Book not found') {
      return res.status(404).json({ success: false, error: message })
    }
    internalError(res, error)
  }
}

export async function getAccountEntitlementsHandler(req: Request, res: Response) {
  try {
    const query = validatedQuery<AdminAccountQuery>(res)
    const account = await resolveAccount(query)
    if (!account) {
      return res.status(404).json({ success: false, error: 'ACCOUNT_NOT_FOUND' })
    }
    const data = await getEntitlements(account.id)
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function grantEntitlementsHandler(req: Request, res: Response) {
  try {
    const body = req.body as AdminGrantEntitlementBody
    const account = await resolveAccount(body)
    if (!account) {
      return res.status(404).json({ success: false, error: 'ACCOUNT_NOT_FOUND' })
    }

    const permissionKeys = [...new Set(body.permissionKeys.map(key => key.trim()))]
    const invalid = permissionKeys.filter(key => !PERMISSION_KEYS.has(key))
    if (invalid.length) {
      return res
        .status(400)
        .json({ success: false, error: 'UNKNOWN_PERMISSION', details: invalid })
    }

    const endsAt = body.endsAt ? new Date(body.endsAt) : null
    await grantPermissions(
      account.id,
      permissionKeys.map(permissionKey => ({
        permissionKey,
        endsAt,
        limitValue: body.limitValue ?? null,
        period: body.period ?? null
      })),
      { sourceType: 'admin', sourceId: req.userId }
    )
    await auditAdminAction({
      actorId: req.userId,
      action: 'admin.entitlements.grant',
      target: account.id,
      detail: { permissionKeys, endsAt: body.endsAt || null },
      ip: req.ip
    })

    const data = await getEntitlements(account.id)
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function revokeEntitlementsHandler(req: Request, res: Response) {
  try {
    const body = req.body as AdminRevokeEntitlementBody
    const account = await resolveAccount(body)
    if (!account) {
      return res.status(404).json({ success: false, error: 'ACCOUNT_NOT_FOUND' })
    }

    const removed = await revokePermissions(account.id, {
      permissionKey: body.permissionKey,
      sourceType: body.sourceType,
      sourceId: body.sourceId
    })
    await auditAdminAction({
      actorId: req.userId,
      action: 'admin.entitlements.revoke',
      target: account.id,
      detail: {
        permissionKey: body.permissionKey || null,
        sourceType: body.sourceType || null,
        sourceId: body.sourceId || null,
        removed
      },
      ip: req.ip
    })

    res.status(200).json({ success: true, data: { removed } })
  } catch (error) {
    internalError(res, error)
  }
}

export async function grantCreditsHandler(req: Request, res: Response) {
  try {
    const body = req.body as AdminGrantCreditsBody
    const account = await resolveAccount(body)
    if (!account) {
      return res.status(404).json({ success: false, error: 'ACCOUNT_NOT_FOUND' })
    }

    const balance = await addCredits(
      account.id,
      body.amount,
      'admin_grant',
      req.userId,
      { reason: body.reason || null }
    )
    await auditAdminAction({
      actorId: req.userId,
      action: 'admin.credits.grant',
      target: account.id,
      detail: { amount: body.amount, reason: body.reason || null, balance },
      ip: req.ip
    })

    res.status(200).json({ success: true, data: { balance } })
  } catch (error) {
    internalError(res, error)
  }
}

export async function refundOrderHandler(req: Request, res: Response) {
  try {
    const { id } = validatedParams<PaymentOrderParams>(res)
    const body = req.body as AdminRefundOrderBody
    const verified = await verifyAdminSensitiveAction(req.userId!, body.password, body.code)
    if (!verified.ok) {
      return res.status(verified.status).json({ success: false, error: verified.error, code: verified.code })
    }

    const order = await prisma.paymentOrder.findUnique({
      where: { id },
      select: { id: true, amountCents: true, refundedCents: true, status: true, userId: true }
    })
    if (!order) return res.status(404).json({ success: false, error: 'ORDER_NOT_FOUND' })
    const requestedCents = body.amountCents ?? order.amountCents - order.refundedCents
    const maxCents = Number.parseInt(process.env.ADMIN_REFUND_MAX_CENTS || '', 10)
    if (Number.isFinite(maxCents) && maxCents > 0 && requestedCents > maxCents) {
      return res.status(400).json({
        success: false,
        error: `单笔退款金额不能超过 ${(maxCents / 100).toFixed(2)} 元`,
        code: 'REFUND_AMOUNT_LIMIT_EXCEEDED'
      })
    }
    const dailyLimitRaw = Number.parseInt(process.env.ADMIN_REFUND_DAILY_LIMIT || '', 10)
    const dailyLimit = Number.isFinite(dailyLimitRaw) && dailyLimitRaw > 0 ? dailyLimitRaw : 50
    const todayCount = await prisma.adminAuditLog.count({
      where: {
        actorId: req.userId,
        action: 'admin.billing.order.refund',
        createdAt: { gte: startOfToday() }
      }
    })
    if (todayCount >= dailyLimit) {
      return res.status(429).json({
        success: false,
        error: `今日退款次数已达上限（${dailyLimit} 笔）`,
        code: 'REFUND_DAILY_LIMIT_EXCEEDED'
      })
    }

    const refund = await refundPaymentOrder(id, {
      amountCents: body.amountCents,
      reason: body.reason
    })
    await auditAdminAction({
      actorId: req.userId,
      action: 'admin.billing.order.refund',
      target: refund.userId,
      detail: {
        orderId: id,
        refundId: refund.id,
        amountCents: refund.amountCents,
        status: refund.status,
        reason: refund.reason
      },
      ip: req.ip
    })
    notifyAdminQuiet(
      '管理员提交退款',
      [
        `订单：${id}`,
        `退款单：${refund.id}`,
        `金额：¥${(refund.amountCents / 100).toFixed(2)}`,
        `原因：${refund.reason || '未填写'}`,
        `状态：${refund.status}`,
        `操作人：${req.userId}`
      ],
      refund.status === 'failed' ? 'error' : 'warn'
    )

    res.status(200).json({ success: true, data: refund })
  } catch (error) {
    const message = (error as Error).message
    if (message === 'ORDER_NOT_FOUND') {
      return res.status(404).json({ success: false, error: message })
    }
    if (message === 'ORDER_NOT_REFUNDABLE' || message === 'REFUND_AMOUNT_EXCEEDED') {
      return res.status(409).json({ success: false, error: message })
    }
    if (message === 'INVALID_REFUND_AMOUNT' || message === 'REFUND_PROVIDER_UNSUPPORTED') {
      return res.status(400).json({ success: false, error: message })
    }
    if ((error as { status?: number }).status) {
      return res.status(502).json({ success: false, error: message })
    }
    internalError(res, error)
  }
}

export async function syncRefundHandler(req: Request, res: Response) {
  try {
    const { id } = validatedParams<IdParams>(res)
    const refund = await syncPaymentRefund(id)
    await auditAdminAction({
      actorId: req.userId,
      action: 'admin.billing.refund.sync',
      target: refund.userId,
      detail: {
        orderId: refund.orderId,
        refundId: refund.id,
        amountCents: refund.amountCents,
        status: refund.status,
        failureReason: refund.failureReason || null
      },
      ip: req.ip
    })
    notifyAdminQuiet(
      '管理员同步退款状态',
      [
        `退款单：${refund.id}`,
        `订单：${refund.orderId}`,
        `状态：${refund.status}`,
        `操作人：${req.userId}`
      ],
      refund.status === 'failed' ? 'warn' : 'info'
    )
    res.status(200).json({ success: true, data: refund })
  } catch (error) {
    const message = (error as Error).message
    if (message === 'REFUND_NOT_FOUND') {
      return res.status(404).json({ success: false, error: message, code: 'REFUND_NOT_FOUND' })
    }
    if ((error as { status?: number }).status) {
      return res.status(502).json({ success: false, error: message, code: 'REFUND_SYNC_FAILED' })
    }
    internalError(res, error)
  }
}

export async function listPlansAdminHandler(_req: Request, res: Response) {
  try {
    const plans = await prisma.membershipPlan.findMany({
      orderBy: [{ subject: 'asc' }, { sortOrder: 'asc' }, { priceCents: 'asc' }],
      include: { permissions: { orderBy: { permissionKey: 'asc' } } }
    })
    res.status(200).json({ success: true, data: plans })
  } catch (error) {
    internalError(res, error)
  }
}

export async function patchPlanHandler(req: Request, res: Response) {
  try {
    const { code } = validatedParams<PlanCodeParams>(res)
    const body = req.body as AdminPlanPatchBody
    const existing = await prisma.membershipPlan.findUnique({ where: { code } })
    if (!existing) {
      return res.status(404).json({ success: false, error: 'PLAN_NOT_FOUND' })
    }

    const plan = await prisma.membershipPlan.update({
      where: { code },
      data: body,
      include: { permissions: { orderBy: { permissionKey: 'asc' } } }
    })
    clearBillingPlansCache()
    await auditAdminAction({
      actorId: req.userId,
      action: 'admin.plan.patch',
      target: code,
      detail: body,
      ip: req.ip
    })

    res.status(200).json({ success: true, data: plan })
  } catch (error) {
    internalError(res, error)
  }
}
