import { registry, readingAnalyzeBody, readingAnalyzeResponse, readingPassagesResponse, badRequest, success } from './registry'

export function registerReadingPaths(): void {
  registry.registerPath({
    method: 'get',
    path: '/api/reading/passages',
    tags: ['reading'],
    summary: '内置分级短文',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(readingPassagesResponse) }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/reading/analyze',
    tags: ['reading'],
    summary: '分析文章认识百分之多少；生词和词表差距只给会员',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: readingAnalyzeBody } } } },
    responses: { 200: success(readingAnalyzeResponse), 400: badRequest }
  })
}
