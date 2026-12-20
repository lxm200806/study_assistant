import { Request, Response } from 'express'
import {
  createClassGroup,
  createClassVipCode,
  getClassMe,
  getOwnedClassGroup,
  joinClassByInviteCode,
  leaveClass,
  redeemClassCapacityCode,
  redeemClassVipCode,
  removeClassMember
} from '../services/class.service'
import { listClassCapacityPackages, listClassVipCodePackages } from '../services/settings.service'
import { internalError } from '../utils/http-errors'
import { validatedParams } from '../validation/validate'
import type {
  ClassCapacityCodeRedeemBody,
  ClassGroupMemberParams,
  ClassGroupParams,
  ClassJoinBody,
  ClassLeaveBody,
  ClassVipCodeCreateBody,
  ClassVipCodeRedeemBody,
  CreateClassGroupBody
} from '../validation/schemas'

const CLASS_ERRORS: Record<string, { status: number; error: string }> = {
  USER_NOT_FOUND: { status: 404, error: '没有这个用户' },
  CLASS_OWNER_REQUIRED: { status: 403, error: '尚未开通班级群主资格，请联系官方商务合作' },
  CLASS_GROUP_QUOTA_FULL: { status: 409, error: '创建的班级数量已达上限，请联系官方增加班级额度' },
  GROUP_NOT_FOUND: { status: 404, error: '班级不存在' },
  GROUP_FORBIDDEN: { status: 403, error: '无权管理该班级' },
  INVITE_INVALID: { status: 400, error: '邀请码无效' },
  OWN_GROUP_JOIN: { status: 400, error: '不能加入自己创建的班级' },
  ALREADY_IN_CLASS: { status: 409, error: '已经在这个班级里了' },
  CLASS_FULL: { status: 409, error: '班级人数已满' },
  NOT_IN_CLASS: { status: 409, error: '不在这个班级中' },
  MEMBER_NOT_FOUND: { status: 404, error: '没有这个成员' },
  NO_VIP_CODE_QUOTA: { status: 409, error: '激活码数量不足，请联系官方增加' },
  VIP_ACTIVE_CANNOT_REMOVE: { status: 409, error: '该成员班级 VIP 未到期，暂不能移出' },
  VIP_CODE_INVALID: { status: 400, error: '激活码无效' },
  VIP_CODE_USED: { status: 409, error: '激活码已使用' },
  VIP_CODE_FORBIDDEN: { status: 403, error: '该激活码不属于当前账号' },
  INVALID_VIP_CODE_TYPE: { status: 400, error: 'VIP 激活码类型只能是月卡或年卡' },
  VIP_PLAN_NOT_READY: { status: 500, error: '会员权益未初始化，请稍后再试' },
  INVALID_NAME: { status: 400, error: '请填写班级名称' },
  CAPACITY_CODE_INVALID: { status: 400, error: '扩容码无效' },
  CAPACITY_CODE_USED: { status: 409, error: '扩容码已使用' },
  CAPACITY_CODE_GROUP_MISMATCH: { status: 400, error: '该扩容码不属于当前班级' },
  INVALID_CAPACITY_TIER: { status: 400, error: '扩容档位只能是 50/100/200/500/1000 人' },
  CODE_GENERATION_FAILED: { status: 500, error: '生成编码失败，请重试' }
}

export function sendClassError(res: Response, error: unknown): boolean {
  const message = (error as Error).message
  const spec = CLASS_ERRORS[message]
  if (!spec) return false
  res.status(spec.status).json({ success: false, error: spec.error, code: message })
  return true
}

export async function getClassCapacityPlansHandler(_req: Request, res: Response) {
  try {
    const data = await listClassCapacityPackages()
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getClassVipCodePlansHandler(_req: Request, res: Response) {
  try {
    const data = await listClassVipCodePackages()
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getClassMeHandler(req: Request, res: Response) {
  try {
    const accountId = req.userId
    if (!accountId) return res.status(401).json({ success: false, error: 'Unauthorized' })
    const data = await getClassMe(accountId)
    res.status(200).json({ success: true, data })
  } catch (error) {
    if (!sendClassError(res, error)) internalError(res, error)
  }
}

export async function createClassGroupHandler(req: Request, res: Response) {
  try {
    const accountId = req.userId
    if (!accountId) return res.status(401).json({ success: false, error: 'Unauthorized' })
    const body = req.body as CreateClassGroupBody
    const data = await createClassGroup(accountId, body.name)
    res.status(201).json({ success: true, data })
  } catch (error) {
    if (!sendClassError(res, error)) internalError(res, error)
  }
}

export async function joinClassHandler(req: Request, res: Response) {
  try {
    const accountId = req.userId
    if (!accountId) return res.status(401).json({ success: false, error: 'Unauthorized' })
    const body = req.body as ClassJoinBody
    const data = await joinClassByInviteCode(accountId, body.inviteCode)
    res.status(200).json({ success: true, data })
  } catch (error) {
    if (!sendClassError(res, error)) internalError(res, error)
  }
}

export async function leaveClassHandler(req: Request, res: Response) {
  try {
    const accountId = req.userId
    if (!accountId) return res.status(401).json({ success: false, error: 'Unauthorized' })
    const body = req.body as ClassLeaveBody
    const data = await leaveClass(accountId, body.groupId)
    res.status(200).json({ success: true, data })
  } catch (error) {
    if (!sendClassError(res, error)) internalError(res, error)
  }
}

export async function redeemClassVipCodeHandler(req: Request, res: Response) {
  try {
    const accountId = req.userId
    if (!accountId) return res.status(401).json({ success: false, error: 'Unauthorized' })
    const body = req.body as ClassVipCodeRedeemBody
    const data = await redeemClassVipCode(accountId, body.code)
    res.status(200).json({ success: true, data })
  } catch (error) {
    if (!sendClassError(res, error)) internalError(res, error)
  }
}

export async function redeemClassCapacityCodeHandler(req: Request, res: Response) {
  try {
    const accountId = req.userId
    if (!accountId) return res.status(401).json({ success: false, error: 'Unauthorized' })
    const body = req.body as ClassCapacityCodeRedeemBody
    const data = await redeemClassCapacityCode(accountId, body.groupId, body.code)
    res.status(200).json({ success: true, data })
  } catch (error) {
    if (!sendClassError(res, error)) internalError(res, error)
  }
}

export async function getOwnedClassGroupHandler(req: Request, res: Response) {
  try {
    const accountId = req.userId
    if (!accountId) return res.status(401).json({ success: false, error: 'Unauthorized' })
    const { id } = validatedParams<ClassGroupParams>(res)
    const data = await getOwnedClassGroup(accountId, id)
    res.status(200).json({ success: true, data })
  } catch (error) {
    if (!sendClassError(res, error)) internalError(res, error)
  }
}

export async function createClassVipCodeHandler(req: Request, res: Response) {
  try {
    const accountId = req.userId
    if (!accountId) return res.status(401).json({ success: false, error: 'Unauthorized' })
    const { id } = validatedParams<ClassGroupParams>(res)
    const body = req.body as ClassVipCodeCreateBody
    const data = await createClassVipCode(accountId, id, {
      memberId: body.memberId,
      type: body.type
    })
    res.status(201).json({ success: true, data })
  } catch (error) {
    if (!sendClassError(res, error)) internalError(res, error)
  }
}

export async function removeClassMemberHandler(req: Request, res: Response) {
  try {
    const accountId = req.userId
    if (!accountId) return res.status(401).json({ success: false, error: 'Unauthorized' })
    const { id, memberId } = validatedParams<ClassGroupMemberParams>(res)
    const data = await removeClassMember(accountId, id, memberId)
    res.status(200).json({ success: true, data })
  } catch (error) {
    if (!sendClassError(res, error)) internalError(res, error)
  }
}
