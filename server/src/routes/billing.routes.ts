import { Router } from 'express'
import { authMiddleware } from '../middleware/auth'
import { requireFeatureFlag } from '../middleware/feature-flag'
import { validateBody, validateParams } from '../validation/validate'
import { asyncHandler } from '../utils/async-handler'
import {
  createPaymentOrderBodySchema,
  payOrderBodySchema,
  paymentOrderParamsSchema,
  wechatPayBodySchema
} from '../validation/schemas'
import {
  closeOrderHandler,
  createOrderHandler,
  getOrderHandler,
  listOrdersHandler,
  listPlansHandler,
  payOrderHandler,
  wechatNotifyHandler,
  wechatPayHandler
} from '../controllers/billing.controller'

const router = Router()

router.get('/plans', asyncHandler(listPlansHandler))
router.post('/wechat/notify', asyncHandler(wechatNotifyHandler))
// 退款回调可以复用同一个处理入口；微信商户平台可配置独立 URL。
router.post('/wechat/refund-notify', asyncHandler(wechatNotifyHandler))
router.use(authMiddleware)
router.get('/orders', asyncHandler(listOrdersHandler))
router.post('/orders', validateBody(createPaymentOrderBodySchema), asyncHandler(createOrderHandler))
router.get(
  '/orders/:id',
  validateParams(paymentOrderParamsSchema),
  asyncHandler(getOrderHandler)
)
router.post(
  '/orders/:id/wechat-pay',
  requireFeatureFlag('wechat_pay'),
  validateParams(paymentOrderParamsSchema),
  validateBody(wechatPayBodySchema),
  asyncHandler(wechatPayHandler)
)
router.post(
  '/orders/:id/close',
  validateParams(paymentOrderParamsSchema),
  asyncHandler(closeOrderHandler)
)
router.post('/orders/:id/pay', validateBody(payOrderBodySchema), asyncHandler(payOrderHandler))

export default router
