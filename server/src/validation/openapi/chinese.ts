import { registry, chineseTodayQuery, pointIdParams, courseIdParams, resourceIdParams, draftIdParams, chineseCourseBody, chineseCoursePreviewBody, chineseCoursePatchBody, chineseLibraryQuery, chineseAdminPatchBody, chineseDraftImportBody, chineseDraftListQuery, chineseDraftPatchBody, chinesePublishBatchBody, chineseReviewBody, courseParams, chineseTodayResponse, chineseReviewResponse, chineseObjectResponse, chineseArrayResponse, badRequest, success } from './registry'

export function registerChineseTodayPaths(): void {
  registry.registerPath({
    method: 'get',
    path: '/api/chinese/courses/{courseId}/today',
    tags: ['chinese'],
    summary: '语文今日队列',
    security: [{ bearerAuth: [] }],
    request: { params: courseParams, query: chineseTodayQuery },
    responses: { 200: success(chineseTodayResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/chinese/courses/{courseId}/review',
    tags: ['chinese'],
    summary: '提交语文复习',
    security: [{ bearerAuth: [] }],
    request: {
      params: courseParams,
      body: { content: { 'application/json': { schema: chineseReviewBody } } }
    },
    responses: { 200: success(chineseReviewResponse), 400: badRequest }
  })
}

export function registerChinesePaths(): void {
  registry.registerPath({
    method: 'get',
    path: '/api/chinese/meta',
    tags: ['chinese'],
    summary: '语文元数据',
    responses: { 200: success(chineseObjectResponse) }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/chinese/library',
    tags: ['chinese'],
    summary: '语文题库',
    security: [{ bearerAuth: [] }],
    request: { query: chineseLibraryQuery },
    responses: { 200: success(chineseObjectResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'patch',
    path: '/api/chinese/library/{pointId}',
    tags: ['chinese'],
    summary: '编辑知识点卡',
    security: [{ bearerAuth: [] }],
    request: {
      params: pointIdParams,
      body: { content: { 'application/json': { schema: chineseAdminPatchBody } } }
    },
    responses: { 200: success(chineseObjectResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/chinese/library/coverage',
    tags: ['chinese'],
    summary: '语文题库覆盖度',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(chineseObjectResponse) }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/chinese/courses',
    tags: ['chinese'],
    summary: '创建语文课程',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: chineseCourseBody } } } },
    responses: { 200: success(chineseObjectResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/chinese/courses',
    tags: ['chinese'],
    summary: '语文课程列表',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(chineseArrayResponse) }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/chinese/courses/preview',
    tags: ['chinese'],
    summary: '预览语文课程',
    security: [{ bearerAuth: [] }],
    request: {
      body: { content: { 'application/json': { schema: chineseCoursePreviewBody } } }
    },
    responses: { 200: success(chineseObjectResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'patch',
    path: '/api/chinese/courses/{courseId}',
    tags: ['chinese'],
    summary: '修改语文课程',
    security: [{ bearerAuth: [] }],
    request: {
      params: courseIdParams,
      body: { content: { 'application/json': { schema: chineseCoursePatchBody } } }
    },
    responses: { 200: success(chineseObjectResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'delete',
    path: '/api/chinese/courses/{courseId}',
    tags: ['chinese'],
    summary: '删除语文课程',
    security: [{ bearerAuth: [] }],
    request: { params: courseIdParams },
    responses: { 200: success(chineseObjectResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/chinese/courses/{courseId}/sync',
    tags: ['chinese'],
    summary: '同步课程题卡',
    security: [{ bearerAuth: [] }],
    request: { params: courseIdParams },
    responses: { 200: success(chineseObjectResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/chinese/courses/{courseId}/plan',
    tags: ['chinese'],
    summary: '语文课程计划',
    security: [{ bearerAuth: [] }],
    request: { params: courseIdParams },
    responses: { 200: success(chineseObjectResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/chinese/courses/{courseId}/stats',
    tags: ['chinese'],
    summary: '语文课程统计',
    security: [{ bearerAuth: [] }],
    request: { params: courseIdParams },
    responses: { 200: success(chineseObjectResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/chinese/resources',
    tags: ['chinese'],
    summary: '语文资源列表',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(chineseArrayResponse) }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/chinese/resources/sync-incremental',
    tags: ['chinese'],
    summary: '增量同步官方资源',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(chineseObjectResponse) }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/chinese/resources/sync-all',
    tags: ['chinese'],
    summary: '全量同步官方资源',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(chineseObjectResponse) }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/chinese/resources/seed',
    tags: ['chinese'],
    summary: '初始化语文资源',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(chineseObjectResponse) }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/chinese/resources/{resourceId}',
    tags: ['chinese'],
    summary: '语文资源详情',
    security: [{ bearerAuth: [] }],
    request: { params: resourceIdParams },
    responses: { 200: success(chineseObjectResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/chinese/resources/{resourceId}/sync',
    tags: ['chinese'],
    summary: '同步单个语文资源',
    security: [{ bearerAuth: [] }],
    request: { params: resourceIdParams },
    responses: { 200: success(chineseObjectResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/chinese/drafts/import',
    tags: ['chinese'],
    summary: '导入题卡草稿',
    security: [{ bearerAuth: [] }],
    request: {
      body: { content: { 'application/json': { schema: chineseDraftImportBody } } }
    },
    responses: { 200: success(chineseObjectResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/chinese/drafts',
    tags: ['chinese'],
    summary: '草稿列表',
    security: [{ bearerAuth: [] }],
    request: { query: chineseDraftListQuery },
    responses: { 200: success(chineseObjectResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/chinese/drafts/publish-batch',
    tags: ['chinese'],
    summary: '批量发布草稿',
    security: [{ bearerAuth: [] }],
    request: {
      body: { content: { 'application/json': { schema: chinesePublishBatchBody } } }
    },
    responses: { 200: success(chineseObjectResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'patch',
    path: '/api/chinese/drafts/{draftId}',
    tags: ['chinese'],
    summary: '编辑草稿',
    security: [{ bearerAuth: [] }],
    request: {
      params: draftIdParams,
      body: { content: { 'application/json': { schema: chineseDraftPatchBody } } }
    },
    responses: { 200: success(chineseObjectResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/chinese/drafts/{draftId}/publish',
    tags: ['chinese'],
    summary: '发布草稿',
    security: [{ bearerAuth: [] }],
    request: { params: draftIdParams },
    responses: { 200: success(chineseObjectResponse), 400: badRequest }
  })
}
