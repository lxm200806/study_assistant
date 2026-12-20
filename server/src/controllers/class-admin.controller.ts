import { Request, Response } from 'express'
import { auditAdminAction } from '../services/audit.service'
import {
  getClassGroupAdmin,
  searchClassGroups,
  updateClassGroupAdmin
} from '../services/class-admin.service'
import { getAppSettings, updateAppSettings } from '../services/settings.service'
import { internalError } from '../utils/http-errors'
import { validatedParams, validatedQuery } from '../validation/validate'
import { sendClassError } from './class.controller'
import type {
  AdminClassPatchBody,
  AdminSettingsPutBody,
  AdminUserQuery,
  IdParams
} from '../validation/schemas'

export async function getAdminSettingsHandler(_req: Request, res: Response) {
  try {
    const data = await getAppSettings()
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function putAdminSettingsHandler(req: Request, res: Response) {
  try {
    const body = req.body as AdminSettingsPutBody
    const data = await updateAppSettings(body)
    await auditAdminAction({
      actorId: req.userId,
      action: 'settings.update',
      target: 'class',
      detail: { ...body },
      ip: req.ip
    })
    res.status(200).json({ success: true, data })
  } catch (error) {
    if ((error as Error).message === 'INVALID_CAPACITY_TIER') {
      return res.status(400).json({ success: false, error: '扩容档位只能是 100/200/500/1000/2000', code: 'INVALID_REQUEST' })
    }
    internalError(res, error)
  }
}

export async function listClassGroupsHandler(_req: Request, res: Response) {
  try {
    const { q } = validatedQuery<AdminUserQuery>(res)
    const items = await searchClassGroups(q)
    res.status(200).json({ success: true, data: { items } })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getClassGroupAdminHandler(_req: Request, res: Response) {
  try {
    const { id } = validatedParams<IdParams>(res)
    const data = await getClassGroupAdmin(id)
    res.status(200).json({ success: true, data })
  } catch (error) {
    if (!sendClassError(res, error)) internalError(res, error)
  }
}

export async function patchClassGroupAdminHandler(req: Request, res: Response) {
  try {
    const { id } = validatedParams<IdParams>(res)
    const body = req.body as AdminClassPatchBody
    const data = await updateClassGroupAdmin(id, body)
    await auditAdminAction({
      actorId: req.userId,
      action: 'class.group.update',
      target: id,
      detail: {
        capacity: body.capacity,
        vipMonthQuota: body.vipMonthQuota,
        vipYearQuota: body.vipYearQuota,
        capacityAfter: data.capacity,
        vipMonthQuotaAfter: data.vipMonthQuota,
        vipYearQuotaAfter: data.vipYearQuota
      },
      ip: req.ip
    })
    res.status(200).json({ success: true, data })
  } catch (error) {
    if (!sendClassError(res, error)) internalError(res, error)
  }
}
