import { registry, createPaymentOrderBody, payOrderBody, wechatPayBody, paymentOrderParams, billingPlansResponse, billingOrderResponse, billingOrdersResponse, wechatPaymentResponse, entitlementsResponse, badRequest, success } from './registry'

export function registerBillingPaths(): void {
  registry.registerPath({
    method: 'get',
    path: '/api/entitlements',
    tags: ['billing'],
    summary: '当前账号权限、订阅与 AI 余额',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(entitlementsResponse) }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/billing/plans',
    tags: ['billing'],
    summary: '会员套餐列表',
    responses: { 200: success(billingPlansResponse) }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/billing/orders',
    tags: ['billing'],
    summary: '我的会员订单',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(billingOrdersResponse) }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/billing/orders',
    tags: ['billing'],
    summary: '创建会员订单',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: createPaymentOrderBody } } } },
    responses: {
      201: success(billingOrderResponse),
      400: badRequest,
      503: { description: '支付渠道未配置' }
    }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/billing/orders/{id}',
    tags: ['billing'],
    summary: '查询会员订单（微信 pending 会同步查询支付状态）',
    security: [{ bearerAuth: [] }],
    request: { params: paymentOrderParams },
    responses: {
      200: success(billingOrderResponse),
      404: { description: '订单不存在' }
    }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/billing/orders/{id}/wechat-pay',
    tags: ['billing'],
    summary: '创建微信支付预支付单（Native/H5/JSAPI/小程序）',
    security: [{ bearerAuth: [] }],
    request: {
      params: paymentOrderParams,
      body: { content: { 'application/json': { schema: wechatPayBody } } }
    },
    responses: {
      200: success(wechatPaymentResponse),
      400: badRequest,
      404: { description: '订单不存在' },
      409: { description: '订单已支付' },
      503: { description: '微信支付未配置' }
    }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/billing/orders/{id}/close',
    tags: ['billing'],
    summary: '关闭未支付会员订单（微信单同步关单）',
    security: [{ bearerAuth: [] }],
    request: { params: paymentOrderParams },
    responses: {
      200: success(billingOrderResponse),
      404: { description: '订单不存在' },
      409: { description: '订单已支付' }
    }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/billing/orders/{id}/pay',
    tags: ['billing'],
    summary: '支付会员订单（仅 mock 渠道；微信走回调/查询）',
    security: [{ bearerAuth: [] }],
    request: {
      params: paymentOrderParams,
      body: { content: { 'application/json': { schema: payOrderBody } } }
    },
    responses: {
      200: success(billingOrderResponse),
      400: badRequest,
      404: { description: '订单不存在' },
      503: { description: '支付渠道未配置' }
    }
  })
}
