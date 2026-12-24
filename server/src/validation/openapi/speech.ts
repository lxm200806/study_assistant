import { z } from 'zod'
import { registry, asrStartBody, asrChunkBody, asrEndBody, transcribeBody, assessBody, ttsQuery, speechResponse, badRequest, success } from './registry'

export function registerSpeechPaths(): void {
  registry.registerPath({
    method: 'get',
    path: '/api/speech/asr/config',
    tags: ['speech'],
    summary: 'ASR 配置',
    security: [{ bearerAuth: [] }],
    responses: { 200: success(speechResponse) }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/speech/asr/session/start',
    tags: ['speech'],
    summary: '开始 ASR 会话',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: asrStartBody } } } },
    responses: { 200: success(speechResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/speech/asr/session/chunk',
    tags: ['speech'],
    summary: '推送 ASR 音频分片',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: asrChunkBody } } } },
    responses: { 200: success(speechResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/speech/asr/session/end',
    tags: ['speech'],
    summary: '结束 ASR 会话',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: asrEndBody } } } },
    responses: { 200: success(speechResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/speech/transcribe',
    tags: ['speech'],
    summary: '整段语音转写',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: transcribeBody } } } },
    responses: { 200: success(speechResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'post',
    path: '/api/speech/assess',
    tags: ['speech'],
    summary: '口语评分',
    security: [{ bearerAuth: [] }],
    request: { body: { content: { 'application/json': { schema: assessBody } } } },
    responses: { 200: success(speechResponse), 400: badRequest }
  })
  registry.registerPath({
    method: 'get',
    path: '/api/tts',
    tags: ['tts'],
    summary: '预渲染音频',
    request: { query: ttsQuery },
    responses: {
      200: {
        description: 'MP3 音频（未配置外部静态地址时本地流式返回）',
        content: { 'audio/mpeg': { schema: z.string().openapi({ format: 'binary' }) } }
      },
      302: { description: '命中外部静态音频（NAS/CDN）时重定向' },
      400: badRequest,
      404: { description: '没有预渲染音频（不播放，不再实时合成）' }
    }
  })
}
