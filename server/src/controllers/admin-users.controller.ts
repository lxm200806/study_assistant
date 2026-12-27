import { Request, Response } from 'express'
import { auditAdminAction } from '../services/audit.service'
import {
  adjustUserZhidou,
  getAdminUser,
  listAdminUsers,
  renameAdminUser,
  setUserClassGroupQuota,
  setUserClassOwner
} from '../services/zhidou-admin.service'
import {
  forceLogoutUser,
  listAdminUserSessions,
  mergeUsers,
  setUserAdminMeta,
  setUserAdminRole,
  setUserDisabled,
  setUserPhone
} from '../services/admin-user-risk.service'
import { notifyAdminQuiet } from '../services/admin-alert.service'
import { verifyAdminSensitiveAction } from '../services/admin-verify.service'
import prisma from '../prisma/client'
import { internalError } from '../utils/http-errors'
import { validatedParams, validatedQuery } from '../validation/validate'
import type {
  AdminMergeBody,
  AdminUserListQuery,
  AdminUserPatchBody,
  AdminUserSessionsQuery,
  AdminZhidouAdjustBody,
  IdParams
} from '../validation/schemas'

function sendUserError(res: Response, error: unknown) {
  const message = (error as Error).message
  if (message === 'USER_NOT_FOUND') return res.status(404).json({ success: false, error: '没有这个用户' })
  if (message === 'INVALID_REASON') return res.status(400).json({ success: false, error: '请选择赠送、消耗或扣除' })
  if (message === 'INVALID_AMOUNT') return res.status(400).json({ success: false, error: '数量必须是正整数' })
  if (message === 'ZHI_DOU_NOT_ENOUGH') return res.status(400).json({ success: false, error: '知豆不够扣' })
  if (message === 'PHONE_TAKEN') {
    return res.status(409).json({ success: false, error: '该手机号已被其他账号使用', code: 'PHONE_TAKEN' })
  }
  if (message === 'CANNOT_DISABLE_SELF') {
    return res.status(400).json({ success: false, error: '不能禁用当前登录的管理员账号', code: 'CANNOT_DISABLE_SELF' })
  }
  if (message === 'CANNOT_CHANGE_OWN_ROLE') {
    return res.status(400).json({ success: false, error: '不能修改自己的管理员角色', code: 'CANNOT_CHANGE_OWN_ROLE' })
  }
  if (message === 'ADMIN_TARGET_FORBIDDEN') {
    return res.status(403).json({ success: false, error: '只有超级管理员可以操作管理员账号', code: 'ADMIN_ROLE_FORBIDDEN' })
  }
  if (message === 'MERGE_SAME_USER') {
    return res.status(400).json({ success: false, error: '不能合并同一个账号', code: 'MERGE_SAME_USER' })
  }
  if (message === 'CANNOT_MERGE_SELF') {
    return res.status(400).json({ success: false, error: '不能把当前登录账号作为被合并账号', code: 'CANNOT_MERGE_SELF' })
  }
  if (message === 'SOURCE_ALREADY_MERGED') {
    return res.status(409).json({ success: false, error: '该账号已经合并过，不能重复合并', code: 'SOURCE_ALREADY_MERGED' })
  }
  if (message === 'TARGET_USER_UNAVAILABLE') {
    return res.status(409).json({ success: false, error: '目标账号已被禁用或已合并，无法作为合并目标', code: 'TARGET_USER_UNAVAILABLE' })
  }
  return internalError(res, error)
}

export async function getAdminMeHandler(req: Request, res: Response) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.userId! },
      select: {
        id: true,
        username: true,
        displayName: true,
        isAdmin: true,
        adminRole: true,
        twoFactorEnabled: true
      }
    })
    if (!user) return res.status(404).json({ success: false, error: '没有这个用户' })
    const adminRole = req.adminRole || user.adminRole
    res.status(200).json({
      success: true,
      data: {
        id: user.id,
        username: user.username,
        displayName: user.displayName || user.username,
        isAdmin: user.isAdmin,
        adminRole,
        isSuperAdmin: adminRole === 'super_admin',
        twoFactorEnabled: user.twoFactorEnabled
      }
    })
  } catch (error) {
    internalError(res, error)
  }
}

export async function searchAdminUsersHandler(_req: Request, res: Response) {
  try {
    const query = validatedQuery<AdminUserListQuery>(res)
    const data = await listAdminUsers(query)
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
    const isSelf = req.userId === id
    const actorRole = req.adminRole || 'super_admin'

    if (body.disabled === true && isSelf) throw new Error('CANNOT_DISABLE_SELF')
    if (body.adminRole !== undefined) {
      if (actorRole !== 'super_admin') throw new Error('ADMIN_TARGET_FORBIDDEN')
      if (isSelf) throw new Error('CANNOT_CHANGE_OWN_ROLE')
    }
    if ((body.disabled === true || body.adminRole !== undefined) && !isSelf) {
      const target = await prisma.user.findUnique({ where: { id }, select: { isAdmin: true } })
      if (target?.isAdmin && actorRole !== 'super_admin') throw new Error('ADMIN_TARGET_FORBIDDEN')
    }

    if (body.displayName !== undefined) {
      await renameAdminUser(id, body.displayName)
      await auditAdminAction({
        actorId: req.userId,
        action: 'user.rename',
        target: id,
        detail: { displayName: body.displayName },
        ip: req.ip
      })
    }
    if (body.classOwnerEnabled !== undefined) {
      await setUserClassOwner(id, body.classOwnerEnabled)
      await auditAdminAction({
        actorId: req.userId,
        action: 'user.class_owner',
        target: id,
        detail: { classOwnerEnabled: body.classOwnerEnabled },
        ip: req.ip
      })
    }
    if (body.classGroupQuota !== undefined) {
      await setUserClassGroupQuota(id, body.classGroupQuota)
      await auditAdminAction({
        actorId: req.userId,
        action: 'user.class_group_quota',
        target: id,
        detail: { classGroupQuota: body.classGroupQuota },
        ip: req.ip
      })
    }
    if (body.disabled === false) {
      await setUserDisabled(id, false)
      await auditAdminAction({
        actorId: req.userId,
        action: 'user.enable',
        target: id,
        detail: {},
        ip: req.ip
      })
    } else if (body.disabled === true || body.disabledReason !== undefined) {
      await setUserDisabled(id, true, body.disabledReason ?? '')
      await auditAdminAction({
        actorId: req.userId,
        action: 'user.disable',
        target: id,
        detail: { reason: body.disabledReason ?? '' },
        ip: req.ip
      })
    }
    if (body.phone !== undefined) {
      await setUserPhone(id, body.phone)
      await auditAdminAction({
        actorId: req.userId,
        action: 'user.phone',
        target: id,
        detail: { phone: body.phone },
        ip: req.ip
      })
    }
    if (body.adminNote !== undefined || body.tags !== undefined) {
      await setUserAdminMeta(id, { adminNote: body.adminNote, tags: body.tags })
      await auditAdminAction({
        actorId: req.userId,
        action: 'user.meta',
        target: id,
        detail: { adminNote: body.adminNote, tags: body.tags },
        ip: req.ip
      })
    }
    if (body.adminRole !== undefined) {
      await setUserAdminRole(id, body.adminRole)
      await auditAdminAction({
        actorId: req.userId,
        action: 'user.admin_role',
        target: id,
        detail: { adminRole: body.adminRole },
        ip: req.ip
      })
    }

    const data = await getAdminUser(id)
    if (!data) return res.status(404).json({ success: false, error: '没有这个用户' })
    res.status(200).json({ success: true, data })
  } catch (error) {
    sendUserError(res, error)
  }
}

export async function listAdminUserSessionsHandler(req: Request, res: Response) {
  try {
    const { id } = validatedParams<IdParams>(res)
    const query = validatedQuery<AdminUserSessionsQuery>(res)
    const data = await listAdminUserSessions(id, query)
    res.status(200).json({ success: true, data })
  } catch (error) {
    sendUserError(res, error)
  }
}

export async function logoutAdminUserHandler(req: Request, res: Response) {
  try {
    const { id } = validatedParams<IdParams>(res)
    const data = await forceLogoutUser(id)
    await auditAdminAction({
      actorId: req.userId,
      action: 'user.logout_all',
      target: id,
      detail: {},
      ip: req.ip
    })
    res.status(200).json({ success: true, data })
  } catch (error) {
    sendUserError(res, error)
  }
}

export async function mergeAdminUsersHandler(req: Request, res: Response) {
  try {
    const body = req.body as AdminMergeBody
    if (body.sourceUserId === req.userId) throw new Error('CANNOT_MERGE_SELF')
    const verified = await verifyAdminSensitiveAction(req.userId!, body.password, body.code)
    if (!verified.ok) {
      return res.status(verified.status).json({ success: false, error: verified.error, code: verified.code })
    }
    const data = await mergeUsers(req.userId!, body.sourceUserId, body.targetUserId)
    await auditAdminAction({
      actorId: req.userId,
      action: 'user.merge',
      target: body.sourceUserId,
      detail: { targetUserId: body.targetUserId, moved: data.moved, skipped: data.skipped },
      ip: req.ip
    })
    notifyAdminQuiet(
      '管理员合并账号',
      [
        `来源账号：${body.sourceUserId}`,
        `目标账号：${body.targetUserId}`,
        `操作人：${req.userId}`
      ],
      'warn'
    )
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
