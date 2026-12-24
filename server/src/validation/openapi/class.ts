import { registry, createClassGroupBody, classJoinBody, classLeaveBody, classGroupParams, classGroupMemberParams, classVipCodeCreateBody, classVipCodeRedeemBody, classCapacityCodeRedeemBody, anyDataResponse, badRequest, success } from './registry'

export function registerClassPaths(): void {
  registry.registerPath({
    method: 'get',
    path: '/api/class/capacity-plans',
    tags: ['class'],
    summary: '班级扩容套餐列表',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(anyDataResponse) }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/class/vip-code-plans',
    tags: ['class'],
    summary: '班级VIP激活码额度套餐列表',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(anyDataResponse) }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/class/me',
    tags: ['class'],
    summary: '我的班级信息',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(anyDataResponse) }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/class/groups',
    tags: ['class'],
    summary: '创建班级群',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: createClassGroupBody } } } },
    responses: { 201: success(anyDataResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/class/groups/{id}',
    tags: ['class'],
    summary: '群主的班级详情',
    security: [{ bearerAuth: [] }],
    request: { params: classGroupParams },
    responses: { 200: success(anyDataResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/class/groups/{id}/vip-codes',
    tags: ['class'],
    summary: '生成绑定成员的 VIP 激活码',
    security: [{ bearerAuth: [] }],
    request: {
      params: classGroupParams,
      body: { content: { 'application/json': { schema: classVipCodeCreateBody } } }
    },
    responses: { 201: success(anyDataResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'delete',
    path: '/api/class/groups/{id}/members/{memberId}',
    tags: ['class'],
    summary: '移出班级成员（VIP 未到期不可移出）',
    security: [{ bearerAuth: [] }],
    request: { params: classGroupMemberParams },
    responses: { 200: success(anyDataResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/class/join',
    tags: ['class'],
    summary: '通过邀请码加入班级',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: classJoinBody } } } },
    responses: { 200: success(anyDataResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/class/leave',
    tags: ['class'],
    summary: '退出班级',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: classLeaveBody } } } },
    responses: { 200: success(anyDataResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/class/vip-codes/redeem',
    tags: ['class'],
    summary: '兑换班级 VIP 激活码',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: classVipCodeRedeemBody } } } },
    responses: { 200: success(anyDataResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/class/capacity-codes/redeem',
    tags: ['class'],
    summary: '兑换班级扩容码（后台生成并绑定班级）',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: classCapacityCodeRedeemBody } } } },
    responses: { 200: success(anyDataResponse), 400: badRequest }
  })
}
