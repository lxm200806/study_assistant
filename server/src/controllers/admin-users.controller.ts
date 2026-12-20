import { Request, Response } from 'express'
import { auditAdminAction } from '../services/audit.service'
import { adjustUserZhidou, getAdminUser, renameAdminUser, searchAdminUsers, setUserClassGroupQuota, setUserClassOwner } from '../services/zhidou-admin.service'
import { internalError } from '../utils/http-errors'
import { validatedParams, validatedQuery } from '../validation/validate'
import type { AdminUserPatchBody, AdminUserQuery, AdminZhidouAdjustBody, IdParams } from '../validation/schemas'

function sendUserError(res: Response, error: unknown) {
  const message = (error as Error).message
  if (message === 'USER_NOT_FOUND') return res.status(404).json({ success: false, error: '没有这个用户' })
  if (message === 'INVALID_REASON') return res.status(400).json({ success: false, error: '请选择赠送、消耗或扣除' })
  if (message === 'INVALID_AMOUNT') return res.status(400).json({ success: false, error: '数量必须是正整数' })
  if (message === 'ZHI_DOU_NOT_ENOUGH') return res.status(400).json({ success: false, error: '知豆不够扣' })
  return internalError(res, error)
}

export async function searchAdminUsersHandler(_req: Request, res: Response) {
  try {
    const { q } = validatedQuery<AdminUserQuery>(res)
    const data = await searchAdminUsers(q)
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getAdminUserHandler(_req: Request, res: Response) {
  try {
    const { id } = validatedParams<IdParams>(res)
    const data = await getAdminUser(id)
    if (!data) return res.status(404).json({ success: false, error: '没有这个用户' })
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function patchAdminUserHandler(req: Request, res: Response) {
  try {
    const { id } = validatedParams<IdParams>(res)
    const body = req.body as AdminUserPatchBody
    let data: Awaited<ReturnType<typeof renameAdminUser>> | null = null
    if (body.displayName !== undefined) {
      data = await renameAdminUser(id, body.displayName)
      await auditAdminAction({
        actorId: req.userId,
        action: 'user.rename',
        target: id,
        detail: { displayName: body.displayName },
        ip: req.ip
      })
    }
    if (body.classOwnerEnabled !== undefined) {
      data = await setUserClassOwner(id, body.classOwnerEnabled)
      await auditAdminAction({
        actorId: req.userId,
        action: 'user.class_owner',
        target: id,
        detail: { classOwnerEnabled: body.classOwnerEnabled },
        ip: req.ip
      })
    }
    if (body.classGroupQuota !== undefined) {
      data = await setUserClassGroupQuota(id, body.classGroupQuota)
      await auditAdminAction({
        actorId: req.userId,
        action: 'user.class_group_quota',
        target: id,
        detail: { classGroupQuota: body.classGroupQuota },
        ip: req.ip
      })
    }
    res.status(200).json({ success: true, data })
  } catch (error) {
    sendUserError(res, error)
  }
}

export async function adjustAdminZhidouHandler(req: Request, res: Response) {
  try {
    const { id } = validatedParams<IdParams>(res)
    const body = req.body as AdminZhidouAdjustBody
    const data = await adjustUserZhidou(req.userId || '', id, body.amount, body.reason, body.note)
    await auditAdminAction({
      actorId: req.userId,
      action: 'zhidou.adjust',
      target: id,
      detail: { amount: body.amount, reason: body.reason, note: body.note, balance: data.balance, delta: data.entry.delta },
      ip: req.ip
    })
    res.status(200).json({ success: true, data })
  } catch (error) {
    sendUserError(res, error)
  }
}
