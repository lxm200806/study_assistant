import {
  registry,
  idParams,
  startVstSessionBody,
  vstAnswerBody,
  vstSessionResponse,
  vstActiveSessionResponse,
  vstSessionListQuery,
  vstSessionListResponse,
  vstAnswerResponse,
  badRequest,
  success
} from './registry'

export function registerVstPaths(): void {
  registry.registerPath({
    method: 'post',
    path: '/api/vst/sessions',
    tags: ['vst'],
    summary: '开词汇量测试会话（normal 60–120 题；deep 会员，再加主题题）',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: startVstSessionBody } } } },
    responses: { 200: success(vstSessionResponse), 400: badRequest, 409: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/vst/sessions/active',
    tags: ['vst'],
    summary: '查进行中的词汇量测试会话（续测）',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(vstActiveSessionResponse), 400: badRequest, 409: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/vst/sessions',
    tags: ['vst'],
    summary: '词汇量测试历史记录（摘要）',
    security: [{ bearerAuth: [] }],
    request: { query: vstSessionListQuery },
    responses: { 200: success(vstSessionListResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/vst/sessions/{id}',
    tags: ['vst'],
    summary: '查词汇量测试会话',
    security: [{ bearerAuth: [] }],
    request: { params: idParams },
    responses: { 200: success(vstSessionResponse), 400: badRequest, 404: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/vst/sessions/{id}/abandon',
    tags: ['vst'],
    summary: '放弃进行中的词汇量测试会话',
    security: [{ bearerAuth: [] }],
    request: { params: idParams },
    responses: { 200: success(vstSessionResponse), 400: badRequest, 404: badRequest, 409: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/vst/sessions/{id}/answers',
    tags: ['vst'],
    summary: '提交一题词汇量测试作答',
    security: [{ bearerAuth: [] }],
    request: {
      params: idParams,
      body: { content: { 'application/json': { schema: vstAnswerBody } } }
    },
    responses: { 200: success(vstAnswerResponse), 400: badRequest, 404: badRequest, 409: badRequest }
  })
}
