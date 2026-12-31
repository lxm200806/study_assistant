import { registry, typingQueueQuery, typingSummaryQuery, typingMarkBody, typingActivityBody, typingHistoryQuery, typingSessionBody, typingArticleAnswerBody, typingDueQuery, idParams, typingAnswerBody, typingAnswerBatchBody, typingQueueResponse, typingAnswerResponse, typingAnswerBatchResponse, typingFlushReviewsResponse, typingSummaryResponse, typingMarkResponse, typingActivityResponse, typingHistoryResponse, typingSessionResponse, typingArticlesResponse, typingArticleResponse, typingDueArticlesResponse, typingArticleAnswerResponse, badRequest, success } from './registry'

export function registerTypingPaths(): void {
  registry.registerPath({
    method: 'get',
    path: '/api/typing/summary',
    tags: ['typing'],
    summary: '拼读统计',
    security: [{ bearerAuth: [] }],
    request: { query: typingSummaryQuery },
    responses: { 200: success(typingSummaryResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/typing/queue',
    tags: ['typing'],
    summary: '取拼读队列',
    security: [{ bearerAuth: [] }],
    request: { query: typingQueueQuery },
    responses: { 200: success(typingQueueResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/typing/answer',
    tags: ['typing'],
    summary: '提交拼读答案',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: typingAnswerBody } } } },
    responses: { 200: success(typingAnswerResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/typing/answer/batch',
    tags: ['typing'],
    summary: '批量提交拼读答案',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: typingAnswerBatchBody } } } },
    responses: { 200: success(typingAnswerBatchResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/typing/reviews/flush',
    tags: ['typing'],
    summary: '结算当天拼读复习',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(typingFlushReviewsResponse) }
  })
  registry.registerPath({
    method: 'put',
    path: '/api/typing/marks',
    tags: ['typing'],
    summary: '收藏/跳过标记',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: typingMarkBody } } } },
    responses: { 200: success(typingMarkResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/typing/activity',
    tags: ['typing'],
    summary: '记录拼读活动',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: typingActivityBody } } } },
    responses: { 200: success(typingActivityResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/typing/history',
    tags: ['typing'],
    summary: '拼读历史',
    security: [{ bearerAuth: [] }],
    request: { query: typingHistoryQuery },
    responses: { 200: success(typingHistoryResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/typing/sessions',
    tags: ['typing'],
    summary: '记录拼读会话',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: typingSessionBody } } } },
    responses: { 201: success(typingSessionResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/typing/articles',
    tags: ['typing'],
    summary: '短文列表',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(typingArticlesResponse) }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/typing/articles/due',
    tags: ['typing'],
    summary: '到期短文句子',
    security: [{ bearerAuth: [] }],
    request: { query: typingDueQuery },
    responses: { 200: success(typingDueArticlesResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/typing/articles/answer',
    tags: ['typing'],
    summary: '提交短文句子答案',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: typingArticleAnswerBody } } } },
    responses: { 200: success(typingArticleAnswerResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/typing/articles/{id}',
    tags: ['typing'],
    summary: '短文详情',
    security: [{ bearerAuth: [] }],
    request: { params: idParams },
    responses: { 200: success(typingArticleResponse), 400: badRequest }
  })
}
