import { Request, Response, NextFunction } from 'express'
import { log } from '../utils/logger'
import { apiErrorBody } from '../utils/api-response'
import { Sentry, sentryEnabled } from '../instrument'
import { notifyAdminQuiet } from '../services/admin-alert.service'

const serverErrorAlertThrottle = new Map<string, number>()

function alertServerError(method: string, path: string, requestId: string | undefined, error: Error) {
  const key = `${method} ${path}`
  const now = Date.now()
  const last = serverErrorAlertThrottle.get(key) || 0
  if (now - last < 60_000) return
  serverErrorAlertThrottle.set(key, now)
  if (serverErrorAlertThrottle.size > 200) serverErrorAlertThrottle.clear()
  notifyAdminQuiet(
    '服务端 5xx 异常',
    [
      `请求：${method} ${path}`,
      `请求ID：${requestId || '—'}`,
      `错误：${error.message}`
    ],
    'error'
  )
}

export function errorMiddleware(err: Error & { type?: string; status?: number }, req: Request, res: Response, _next: NextFunction) {
  const path = req.originalUrl.split('?')[0]
  const requestId = req.requestId

  if (err.type === 'entity.too.large') {
    log('warn', 'request_error', {
      requestId,
      method: req.method,
      path,
      status: 413,
      error: 'AUDIO_TOO_LARGE'
    })
    return res.status(413).json(apiErrorBody('AUDIO_TOO_LARGE', 'AUDIO_TOO_LARGE'))
  }

  const status = err.status || 500
  // 5xx 只暴露通用错误码，避免把 Prisma / 内部实现细节返回给客户端
  if (status >= 500) {
    if (sentryEnabled) Sentry.captureException(err)
    log('error', 'unhandled_error', {
      requestId,
      method: req.method,
      path,
      status,
      error: err.message,
      stack: err.stack
    })
    alertServerError(req.method, path, requestId, err)
    return res.status(status).json(apiErrorBody('INTERNAL_ERROR', 'INTERNAL_ERROR'))
  }

  log('warn', 'request_error', {
    requestId,
    method: req.method,
    path,
    status,
    error: err.message
  })
  res.status(status).json(apiErrorBody(err.message, 'REQUEST_FAILED'))
}
