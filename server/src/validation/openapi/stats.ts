import { registry, dailyStatsResponse, weeklyReportResponse, success } from './registry'

export function registerStatsPaths(): void {
  registry.registerPath({
    method: 'get',
    path: '/api/stats/daily',
    tags: ['stats'],
    summary: '今日学习统计',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(dailyStatsResponse) }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/stats/weekly-report',
    tags: ['stats'],
    summary: '近 7 天学习报告',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(weeklyReportResponse) }
  })
}
