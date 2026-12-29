import { timingSafeEqual } from 'node:crypto'
import { Router, type NextFunction, type Request, type Response } from 'express'
import { getBotControlHandler, postBotStatusHandler } from '../controllers/bot.controller'
import { apiErrorBody } from '../utils/api-response'
import { botStatusBodySchema } from '../validation/schemas'
import { validateBody } from '../validation/validate'

/**
 * 学习机器人控制通道（不走用户 Bearer 鉴权，靠 X-Bot-Token 与 BOT_CONTROL_TOKEN 匹配）。
 * 只挂在主 api（app.ts），bot 容器通过 http://api:3004/api 访问。
 * BOT_CONTROL_TOKEN 每次请求时读取，未配置则整条通道关闭（503）。
 */
const router = Router()

function safeEqual(provided: string, expected: string): boolean {
  const left = Buffer.from(provided, 'utf8')
  const right = Buffer.from(expected, 'utf8')
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

function requireBotToken(req: Request, res: Response, next: NextFunction): void {
  const expected = (process.env.BOT_CONTROL_TOKEN || '').trim()
  if (expected.length === 0) {
    res.status(503).json(apiErrorBody('Bot control is disabled', 'BOT_CONTROL_DISABLED'))
    return
  }
  const raw = req.headers['x-bot-token']
  const provided = (Array.isArray(raw) ? raw[0] : raw ?? '').trim()
  if (provided.length === 0 || !safeEqual(provided, expected)) {
    res.status(401).json(apiErrorBody('Invalid bot token', 'BOT_TOKEN_INVALID'))
    return
  }
  next()
}

router.use(requireBotToken)
router.get('/control', getBotControlHandler)
router.post('/status', validateBody(botStatusBodySchema), postBotStatusHandler)

export default router
