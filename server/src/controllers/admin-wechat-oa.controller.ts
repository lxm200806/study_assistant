import { Request, Response } from 'express'
import { auditAdminAction } from '../services/audit.service'
import {
  getWechatOaConversation,
  listWechatOaConversations,
  replyWechatOaConversation
} from '../services/wechat-oa-admin.service'
import { WechatOaError } from '../services/wechat-oa.service'
import { internalError } from '../utils/http-errors'
import { validatedQuery } from '../validation/validate'
import type {
  AdminWechatOaConversationQuery,
  AdminWechatOaMessagesQuery,
  AdminWechatOaReplyBody
} from '../validation/schemas'

export async function listWechatOaConversationsHandler(_req: Request, res: Response) {
  try {
    const query = validatedQuery<AdminWechatOaConversationQuery>(res)
    const data = await listWechatOaConversations(query)
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function getWechatOaConversationHandler(_req: Request, res: Response) {
  try {
    const query = validatedQuery<AdminWechatOaMessagesQuery>(res)
    const data = await getWechatOaConversation(query)
    res.status(200).json({ success: true, data })
  } catch (error) {
    internalError(res, error)
  }
}

export async function replyWechatOaHandler(req: Request, res: Response) {
  try {
    const body = req.body as AdminWechatOaReplyBody
    const data = await replyWechatOaConversation({
      openid: body.openid,
      content: body.content,
      actorId: req.userId
    })
    await auditAdminAction({
      actorId: req.userId,
      action: 'wechat_oa.reply',
      target: body.openid,
      detail: { length: body.content.length },
      ip: req.ip
    })
    res.status(201).json({ success: true, data })
  } catch (error) {
    if (error instanceof WechatOaError) {
      res.status(error.status).json({ success: false, error: error.message, code: error.code })
      return
    }
    internalError(res, error)
  }
}
