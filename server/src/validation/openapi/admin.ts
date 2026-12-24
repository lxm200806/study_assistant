import { registry, adminClassCapacityCodeCreateBody, adminSettingsPutBody, adminClassPatchBody, adminClassQuery, idParams, adminMissingWordsQuery, adminAuditQuery, anyDataResponse, adminResponse, badRequest, success } from './registry'

export function registerAdminContentPaths(): void {
  registry.registerPath({
    method: 'get',
    path: '/api/admin/vocabulary/missing/summary',
    tags: ['admin'],
    summary: '缺词摘要',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(adminResponse) }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/admin/vocabulary/missing',
    tags: ['admin'],
    summary: '缺词列表',
    security: [{ bearerAuth: [] }],
    request: { query: adminMissingWordsQuery },
    responses: { 200: success(adminResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/admin/audit',
    tags: ['admin'],
    summary: '管理端审计日志',
    security: [{ bearerAuth: [] }],
    request: { query: adminAuditQuery },
    responses: { 200: success(anyDataResponse), 400: badRequest }
  })
}

export function registerAdminClassPaths(): void {
  registry.registerPath({
    method: 'get',
    path: '/api/admin/settings',
    tags: ['admin'],
    summary: '读取系统配置',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(anyDataResponse) }
  })
  registry.registerPath({
    method: 'put',
    path: '/api/admin/settings',
    tags: ['admin'],
    summary: '更新系统配置',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: adminSettingsPutBody } } } },
    responses: { 200: success(anyDataResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/admin/classes',
    tags: ['admin'],
    summary: '班级群列表',
    security: [{ bearerAuth: [] }],
    request: { query: adminClassQuery },
    responses: { 200: success(anyDataResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/admin/classes/{id}',
    tags: ['admin'],
    summary: '班级群详情',
    security: [{ bearerAuth: [] }],
    request: { params: idParams },
    responses: { 200: success(anyDataResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'patch',
    path: '/api/admin/classes/{id}',
    tags: ['admin'],
    summary: '调整班级容量与激活码配额',
    security: [{ bearerAuth: [] }],
    request: {
      params: idParams,
      body: { content: { 'application/json': { schema: adminClassPatchBody } } }
    },
    responses: { 200: success(anyDataResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/admin/class-capacity-codes',
    tags: ['admin'],
    summary: '后台班级扩容码记录列表',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(anyDataResponse) }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/admin/class-capacity-codes',
    tags: ['admin'],
    summary: '后台生成班级扩容码（绑定班级，档位与扩容套餐一致）',
    security: [{ bearerAuth: [] }],
    request: {
      body: { content: { 'application/json': { schema: adminClassCapacityCodeCreateBody } } }
    },
    responses: { 201: success(anyDataResponse), 400: badRequest }
  })
}
