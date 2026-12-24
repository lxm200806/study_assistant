import { z } from 'zod'
import { registry, chatSendBody, chatHistoryQuery, chatSendResponse, chatHistoryResponse, chatQuotaResponse, badRequest, success } from './registry'

export function registerChatPaths(): void {
  registry.registerPath({
    method: 'post',
    path: '/api/chat/send',
    tags: ['chat'],
    summary: '发送聊天消息',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: chatSendBody } } } },
    responses: { 200: success(chatSendResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/chat/stream',
    tags: ['chat'],
    summary: 'SSE 流式聊天',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: chatSendBody } } } },
    responses: {
      200: {
        description: 'SSE 事件流（event: token / done / error）',
        content: { 'text/event-stream': { schema: z.string() } }
      },
      400: badRequest
    }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/chat/history',
    tags: ['chat'],
    summary: '聊天历史',
    security: [{ bearerAuth: [] }],
    request: { query: chatHistoryQuery },
    responses: { 200: success(chatHistoryResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/chat/quota',
    tags: ['chat'],
    summary: '聊天剩余额度',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(chatQuotaResponse) }
  })
}
