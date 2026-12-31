import 'dotenv/config'
import express, { type Request, type Response } from 'express'
import cors from 'cors'
import swaggerUi from 'swagger-ui-express'

import authRoutes from './routes/auth.routes'
import vocabRoutes from './routes/vocab.routes'
import trainingRoutes from './routes/training.routes'
import chatRoutes from './routes/chat.routes'
import bookRoutes from './routes/book.routes'
import statsRoutes from './routes/stats.routes'
import adminRoutes from './routes/admin.routes'
import opsRoutes from './routes/ops.routes'
import ttsRoutes from './routes/tts.routes'
import speechRoutes from './routes/speech.routes'
import typingRoutes from './routes/typing.routes'
import screeningRoutes from './routes/screening.routes'
import chineseRoutes from './chinese/chinese.routes'
import billingRoutes from './routes/billing.routes'
import pushRoutes from './routes/push.routes'
import entitlementRoutes from './routes/entitlement.routes'
import zhidouRoutes from './routes/zhidou.routes'
import classRoutes from './routes/class.routes'
import vstRoutes from './routes/vst.routes'
import readingRoutes from './routes/reading.routes'
import feedbackRoutes from './routes/feedback.routes'
import wechatOaRoutes from './routes/wechat-oa.routes'
import botRoutes from './routes/bot.routes'
import { getSiteAnnouncement, getSiteFeatureFlags } from './services/settings.service'
import { requireFeatureFlag } from './middleware/feature-flag'
import { errorMiddleware } from './middleware/error'
import { requestContext } from './middleware/request-context'
import { accessLog } from './middleware/access-log'
import { metricsMiddleware, renderMetrics } from './middleware/metrics'
import { securityHeaders } from './middleware/security-headers'
import { getBootState } from './bootstrap'
import { isProduction } from './config/env'
import { openApiDocument } from './validation/openapi'
import { apiErrorBody } from './utils/api-response'
import prisma from './prisma/client'

declare global {
  namespace Express {
    interface Request {
      /** 微信支付回调验签需要原始 JSON 字符串。 */
      rawBody?: string
    }
  }
}

function captureRawBody(req: Request, _res: Response, buffer: Buffer) {
  if (buffer?.length) req.rawBody = buffer.toString('utf8')
}

function resolveCorsOrigin(): cors.CorsOptions['origin'] {
  const configured = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
  if (configured.length > 0) {
    return (origin, callback) => callback(null, !origin || configured.includes(origin))
  }
  // 生产默认只允许同源（不返回 CORS 头）；开发放行任意来源，便于手机调试
  return isProduction() ? false : true
}

export function createApp() {
  const app = express()
  // 生产由 Nginx 反向代理；用于获取真实客户端 IP（H5 支付 payer_client_ip、限流）
  app.set('trust proxy', 1)

  app.use(requestContext())
  app.use(metricsMiddleware())
  app.use(accessLog())
  app.use(securityHeaders())
  app.use(cors({ origin: resolveCorsOrigin(), credentials: true }))
  // 微信服务号消息回调使用 XML 明文（text/xml），单独按文本接收
  app.use(
    ['/api/wechat/oa', '/api/v1/wechat/oa'],
    express.text({ type: ['text/xml', 'application/xml'], limit: '256kb' })
  )
  // 语音接口需要上传 base64 音频分片；其余接口限制为 2MB。
  // Only payment callbacks need the original JSON bytes for signature verification;
  // keeping a second raw-body string for every study request creates avoidable GC work.
  app.use(
    ['/api/speech', '/api/v1/speech'],
    express.json({ limit: '15mb' })
  )
  app.use(
    ['/api/billing/wechat/notify', '/api/billing/wechat/refund-notify',
      '/api/v1/billing/wechat/notify', '/api/v1/billing/wechat/refund-notify'],
    express.json({ limit: '2mb', verify: captureRawBody })
  )
  app.use(express.json({ limit: '2mb' }))

  // `/api` 保持不变；同时提供 `/api/v1` 别名，便于新客户端固定版本。
  const mountApi = (base: string) => {
    app.use(`${base}/auth`, authRoutes)
    app.use(`${base}/vocab`, vocabRoutes)
    app.use(`${base}/training`, trainingRoutes)
    app.use(`${base}/chat`, requireFeatureFlag('chat'), chatRoutes)
    app.use(`${base}/books`, bookRoutes)
    app.use(`${base}/stats`, statsRoutes)
    app.use(`${base}/admin`, adminRoutes)
    app.use(`${base}/ops`, opsRoutes)
    app.use(`${base}/tts`, ttsRoutes)
    app.use(`${base}/speech`, requireFeatureFlag('speech'), speechRoutes)
    app.use(`${base}/typing`, typingRoutes)
    app.use(`${base}/screening`, screeningRoutes)
    app.use(`${base}/chinese`, chineseRoutes)
    app.use(`${base}/billing`, billingRoutes)
    app.use(`${base}/push`, pushRoutes)
    app.use(`${base}/entitlements`, entitlementRoutes)
    app.use(`${base}/zhidou`, zhidouRoutes)
    app.use(`${base}/class`, classRoutes)
    app.use(`${base}/vst`, vstRoutes)
    app.use(`${base}/reading`, readingRoutes)
    app.use(`${base}/feedback`, feedbackRoutes)
    app.use(`${base}/wechat/oa`, wechatOaRoutes)
    app.use(`${base}/bot`, botRoutes)
    app.get(`${base}/public/site`, async (_req, res, next) => {
      try {
        const [announcement, featureFlags] = await Promise.all([
          getSiteAnnouncement(),
          getSiteFeatureFlags()
        ])
        res.json({ success: true, data: { announcement, featureFlags } })
      } catch (error) {
        next(error)
      }
    })
  }
  mountApi('/api')
  mountApi('/api/v1')

  if (!isProduction()) {
    app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openApiDocument))
  }

  app.get('/', (_req, res) => {
    res.json({ success: true, data: { name: '知语 API', version: '1.0.0' } })
  })

  app.get('/health', (_req, res) => {
    res.json({ success: true, data: { status: 'ok' } })
  })

  // 容量探测：不登录、不查库，只确认请求到达接口进程。
  app.get('/api/ping', (_req, res) => {
    res.json({ success: true, data: { ack: true } })
  })
  app.get('/api/v1/ping', (_req, res) => {
    res.json({ success: true, data: { ack: true } })
  })

  app.get('/metrics', (req, res) => {
    const token = process.env.METRICS_TOKEN
    if (token) {
      const header = req.headers.authorization
      const queryToken = typeof req.query.token === 'string' ? req.query.token : ''
      if (header !== `Bearer ${token}` && queryToken !== token) {
        res.status(404).end()
        return
      }
    }
    res.type('text/plain; version=0.0.4').send(renderMetrics())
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

  // 未命中任何路由时也返回统一的 JSON 错误信封，避免 Express 默认 HTML 404
  app.use((_req, res) => {
    res.status(404).json(apiErrorBody('Not found', 'NOT_FOUND'))
  })

  app.use(errorMiddleware)

  return app
}
