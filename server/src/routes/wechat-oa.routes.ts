import { Router } from 'express'
import {
  wechatOaWebhookGetHandler,
  wechatOaWebhookPostHandler
} from '../controllers/wechat-oa.controller'
import { asyncHandler } from '../utils/async-handler'

const router = Router()

// 微信服务器回调：不走 Bearer 鉴权，靠 URL 上的 signature 验签。
router.get('/webhook', wechatOaWebhookGetHandler)
router.post('/webhook', asyncHandler(wechatOaWebhookPostHandler))

export default router
