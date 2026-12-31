import type { RequestHandler } from 'express'
import { log } from '../utils/logger'

const SKIP_PATHS = new Set(['/health', '/ready', '/api/ping', '/api/v1/ping'])
const SLOW_REQUEST_MS = Math.max(0, Number(process.env.ACCESS_LOG_SLOW_MS ?? 1_000))
const SAMPLE_RATE = Math.min(1, Math.max(0, Number(process.env.ACCESS_LOG_SAMPLE_RATE ?? 0)))

/** 记录错误、慢请求和少量成功请求；避免在高吞吐学习请求上持续 JSON stringify/stdout I/O。 */
export function accessLog(): RequestHandler {
  return (req, res, next) => {
    if (req.method === 'OPTIONS' || SKIP_PATHS.has(req.path) || req.path.startsWith('/api-docs')) {
      next()
      return
    }

    const startedAt = process.hrtime.bigint()
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6
      const status = res.statusCode
      const shouldLog = status >= 400 || durationMs >= SLOW_REQUEST_MS || Math.random() < SAMPLE_RATE
      if (!shouldLog) return
      const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info'
      log(level, 'http_request', {
        requestId: req.requestId,
        method: req.method,
        path: req.originalUrl.split('?')[0],
        status,
        durationMs: Math.round(durationMs * 10) / 10,
        userId: req.userId,
        learnerId: req.learnerId
      })
    })

    next()
  }
}
