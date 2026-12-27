import 'dotenv/config'
import express from 'express'
import cors from 'cors'

import authRoutes from './routes/auth.routes'
import adminRoutes from './routes/admin.routes'
import opsRoutes from './routes/ops.routes'
import chineseRoutes from './chinese/chinese.routes'
import { errorMiddleware } from './middleware/error'
import { requestContext } from './middleware/request-context'
import { accessLog } from './middleware/access-log'
import { securityHeaders } from './middleware/security-headers'
import { getBootState } from './bootstrap'
import { isProduction } from './config/env'
import { apiErrorBody } from './utils/api-response'
import prisma from './prisma/client'

function resolveCorsOrigin(): cors.CorsOptions['origin'] {
  const configured = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
  if (configured.length > 0) {
    return (origin, callback) => callback(null, !origin || configured.includes(origin))
  }
  return isProduction() ? false : true
}

/** 管理接口：登录、用户/知豆、机器状态。不挂学员练习路由，也不做词书初始化。 */
export function createAdminApp() {
  const app = express()
  app.set('trust proxy', 1)
  app.use(requestContext())
  app.use(accessLog())
  app.use(securityHeaders())
  app.use(cors({ origin: resolveCorsOrigin(), credentials: true }))
  app.use(express.json({ limit: '8mb' }))

  const mountApi = (base: string) => {
    app.use(`${base}/auth`, authRoutes)
    app.use(`${base}/admin`, adminRoutes)
    app.use(`${base}/ops`, opsRoutes)
    app.use(`${base}/chinese`, chineseRoutes)
  }
  mountApi('/api')
  mountApi('/api/v1')

  app.get('/health', (_req, res) => {
    res.json({ success: true, data: { status: 'ok' } })
  })

  app.get('/ready', async (_req, res) => {
    const state = getBootState()
    if (!state.ready) {
      return res.status(503).json({ success: false, data: state, error: 'starting' })
    }
    try {
      await prisma.$queryRaw`SELECT 1`
      return res.json({ success: true, data: state })
    } catch {
      return res.status(503).json({ success: false, data: state, error: 'database unavailable' })
    }
  })

  app.use((_req, res) => {
    res.status(404).json(apiErrorBody('Not found', 'NOT_FOUND'))
  })
  app.use(errorMiddleware)
  return app
}
