import { registry, vocabListQuery, wordScoresQuery, randomCountQuery, globalMapQuery, dueCountQuery, bookSessionQuery, bookPreferencesBody, bookMapQuery, screeningQueueQuery, screeningAnswerBody, screeningAnswerBatchBody, reviewQuery, historyQuery, idParams, practiceBody, practiceBatchBody, completeSessionBody, practiceBatchResponse, bookParams, bookUnitParams, vocabListResponse, vocabDetailResponse, vocabStatsResponse, wordScoresResponse, globalMapResponse, bookProgressResponse, dueCountResponse, bookRandomResponse, bookSessionResponse, bookMapResponse, practiceResponse, completeSessionResponse, screeningQueueResponse, screeningAnswerResponse, screeningAnswerBatchResponse, bookListResponse, bookDetailResponse, bookUnitsResponse, bookUnitResponse, bookPreferencesResponse, reviewResponse, historyResponse, badRequest, success } from './registry'

export function registerLearningPaths(): void {
  registry.registerPath({
    method: 'get',
    path: '/api/books',
    tags: ['books'],
    summary: '词书列表',
    responses: { 200: success(bookListResponse) }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/books/preferences',
    tags: ['books'],
    summary: '读取学习者词书偏好',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(bookPreferencesResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'put',
    path: '/api/books/preferences',
    tags: ['books'],
    summary: '更新学习者词书偏好',
    security: [{ bearerAuth: [] }],
    request: {
      body: { content: { 'application/json': { schema: bookPreferencesBody } } }
    },
    responses: { 200: success(bookPreferencesResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/books/{code}',
    tags: ['books'],
    summary: '词书详情',
    security: [{ bearerAuth: [] }],
    request: { params: bookParams },
    responses: { 200: success(bookDetailResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/books/{code}/units',
    tags: ['books'],
    summary: '词书单元列表',
    security: [{ bearerAuth: [] }],
    request: { params: bookParams },
    responses: { 200: success(bookUnitsResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/books/{code}/units/{unitId}',
    tags: ['books'],
    summary: '词书单元单词',
    security: [{ bearerAuth: [] }],
    request: { params: bookUnitParams },
    responses: { 200: success(bookUnitResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/books/{code}/due-count',
    tags: ['books'],
    summary: '词书待复习数量',
    security: [{ bearerAuth: [] }],
    request: { params: bookParams, query: dueCountQuery },
    responses: { 200: success(dueCountResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/books/{code}/progress',
    tags: ['books'],
    summary: '词书进度',
    security: [{ bearerAuth: [] }],
    request: { params: bookParams },
    responses: { 200: success(bookProgressResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/books/{code}/random',
    tags: ['books'],
    summary: '词书随机词',
    security: [{ bearerAuth: [] }],
    request: { params: bookParams, query: randomCountQuery },
    responses: { 200: success(bookRandomResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/books/{code}/session',
    tags: ['books'],
    summary: '取训练会话',
    security: [{ bearerAuth: [] }],
    request: { params: bookParams, query: bookSessionQuery },
    responses: { 200: success(bookSessionResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/vocab',
    tags: ['vocab'],
    summary: '词汇列表',
    security: [{ bearerAuth: [] }],
    request: { query: vocabListQuery },
    responses: { 200: success(vocabListResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/vocab/random',
    tags: ['vocab'],
    summary: '随机词汇',
    security: [{ bearerAuth: [] }],
    request: { query: randomCountQuery },
    responses: { 200: success(vocabListResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/vocab/stats',
    tags: ['vocab'],
    summary: '词汇统计',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(vocabStatsResponse) }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/vocab/scores',
    tags: ['vocab'],
    summary: '单词掌握分总览',
    security: [{ bearerAuth: [] }],
    request: { query: wordScoresQuery },
    responses: { 200: success(wordScoresResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/vocab/maps/global',
    tags: ['vocab'],
    summary: '全局词汇图谱',
    security: [{ bearerAuth: [] }],
    request: { query: globalMapQuery },
    responses: { 200: success(globalMapResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/vocab/maps/book/{code}',
    tags: ['vocab'],
    summary: '词书掌握图谱',
    security: [{ bearerAuth: [] }],
    request: { params: bookParams, query: bookMapQuery },
    responses: { 200: success(bookMapResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/vocab/{id}',
    tags: ['vocab'],
    summary: '词汇详情',
    security: [{ bearerAuth: [] }],
    request: { params: idParams },
    responses: { 200: success(vocabDetailResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/training/practice',
    tags: ['training'],
    summary: '提交一次练习',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: practiceBody } } } },
    responses: { 200: success(practiceResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/training/practice/batch',
    tags: ['training'],
    summary: '批量提交练习',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: practiceBatchBody } } } },
    responses: { 200: success(practiceBatchResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/training/session/complete',
    tags: ['training'],
    summary: '结算训练会话',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: completeSessionBody } } } },
    responses: { 200: success(completeSessionResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/training/review',
    tags: ['training'],
    summary: '待复习队列',
    security: [{ bearerAuth: [] }],
    request: { query: reviewQuery },
    responses: { 200: success(reviewResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/training/history',
    tags: ['training'],
    summary: '训练历史',
    security: [{ bearerAuth: [] }],
    request: { query: historyQuery },
    responses: { 200: success(historyResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/screening/queue',
    tags: ['training'],
    summary: '快速筛选队列',
    security: [{ bearerAuth: [] }],
    request: { query: screeningQueueQuery },
    responses: { 200: success(screeningQueueResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/screening/answer',
    tags: ['training'],
    summary: '提交一次快速筛选',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: screeningAnswerBody } } } },
    responses: { 200: success(screeningAnswerResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/screening/answer/batch',
    tags: ['training'],
    summary: '批量提交快速筛选答案',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: screeningAnswerBatchBody } } } },
    responses: { 200: success(screeningAnswerBatchResponse), 400: badRequest }
  })
}
