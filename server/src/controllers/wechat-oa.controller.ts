import { Request, Response } from 'express'
import { verifyWechatOaSignature } from '../services/wechat-oa-logic'
import {
  getWechatOaWebhookToken,
  handleWechatOaWebhookMessage,
  WechatOaError
} from '../services/wechat-oa.service'

function queryString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** 公众号服务器配置 URL 校验：校验签名后原样返回 echostr。 */
export function wechatOaWebhookGetHandler(req: Request, res: Response) {
  const token = getWechatOaWebhookToken()
  if (!token) {
    res.status(503).type('text/plain').send('wechat oa webhook not configured')
    return
  }
  const query = req.query as Record<string, unknown>
  const signature = queryString(query.signature)
  const timestamp = queryString(query.timestamp)
  const nonce = queryString(query.nonce)
  if (!verifyWechatOaSignature({ token, signature, timestamp, nonce })) {
    res.status(403).type('text/plain').send('invalid signature')
    return
  }
  res.status(200).type('text/plain').send(queryString(query.echostr))
}

/** 公众号消息与事件回调；XML 明文模式，5 秒内写回被动回复。 */
export async function wechatOaWebhookPostHandler(req: Request, res: Response) {
  const query = req.query as Record<string, unknown>
  const xml = typeof req.body === 'string' ? req.body : ''
  try {
    const reply = await handleWechatOaWebhookMessage({
      xml,
      signature: queryString(query.signature),
      timestamp: queryString(query.timestamp),
      nonce: queryString(query.nonce)
    })
    if (reply === 'success') {
      res.status(200).type('text/plain').send('success')
    } else {
      res.status(200).type('application/xml').send(reply)
    }
  } catch (error) {
    if (error instanceof WechatOaError) {
      if (error.code === 'WECHAT_OA_WEBHOOK_NOT_CONFIGURED') {
        console.error('[wechat-oa] webhook called but WECHAT_OA_TOKEN is not configured')
        res.status(503).type('text/plain').send('wechat oa webhook not configured')
        return
      }
      if (error.code === 'WECHAT_OA_SIGNATURE_INVALID') {
        res.status(403).type('text/plain').send('invalid signature')
        return
      }
      console.error('[wechat-oa] webhook error:', error.code, error.message)
      res.status(200).type('text/plain').send('success')
      return
    }
    console.error('[wechat-oa] webhook unexpected error:', error)
    res.status(200).type('text/plain').send('success')
  }
}
