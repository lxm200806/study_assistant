import { Request, Response, NextFunction } from 'express'
import { verifyAccessToken } from '../utils/jwt'
import { assertAuthConfig } from '../config/env'
import prisma from '../prisma/client'
import { todayKey } from '../utils/date-key'
import { apiErrorBody } from '../utils/api-response'
import { kvIncrWindow, touchPresence } from '../services/kv.service'
import {
  isAuthCacheEnabled,
  readSessionCache,
  readUserCache,
  writeSessionCache,
  writeUserCache,
  writeVersionCache
} from '../services/auth-cache.service'
import { log } from '../utils/logger'

assertAuthConfig()

declare global {
  namespace Express {
    interface Request {
      userId?: string
      username?: string
      learnerId?: string
      accountType?: string
      sessionId?: string
    }
  }
}

type ActiveLearner = {
  id: string
  accountId: string
  archivedAt: Date | null
}

/** 进程内按「账号+日期」节流：每人每天只发一次 Redis 计数（原来每个请求都 INCR+PTTL）。 */
const dauTouched = new Map<string, string>()

export function resetAccountActiveThrottle(): void {
  dauTouched.clear()
}

/** 每个账号每天最多写一次 DAU，避免鉴权请求每次都 upsert。 */
async function recordAccountActiveThrottled(userId: string): Promise<void> {
  const date = todayKey()
  if (dauTouched.get(userId) === date) return
  dauTouched.set(userId, date)
  try {
    const { count } = await kvIncrWindow(`dau:${userId}:${date}`, 24 * 60 * 60 * 1000)
    if (count !== 1) return
    await prisma.accountDailyActive.upsert({
      where: { userId_date: { userId, date } },
      create: { userId, date },
      update: { lastSeenAt: new Date() }
    })
  } catch (error) {
    if (dauTouched.get(userId) === date) dauTouched.delete(userId)
    throw error
  }
}

function recordAccountActive(userId: string): void {
  void recordAccountActiveThrottled(userId).catch(error =>
    log('warn', 'account_active_failed', {
      userId,
      error: (error as Error).message
    })
  )
  void touchPresence(userId).catch(error =>
    log('warn', 'presence_failed', {
      userId,
      error: (error as Error).message
    })
  )
}

async function resolveActiveLearner(
  userId: string,
  activeLearner: ActiveLearner | null
): Promise<string | undefined> {
  if (activeLearner && activeLearner.accountId === userId && !activeLearner.archivedAt) {
    return activeLearner.id
  }

  const first = await prisma.learner.findFirst({
    where: { accountId: userId, archivedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true }
  })
  if (!first) return undefined

  await prisma.user.update({
    where: { id: userId },
    data: { activeLearnerId: first.id }
  })
  return first.id
}

export function authMiddleware(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json(apiErrorBody('Unauthorized', 'UNAUTHORIZED'))
  }

  const token = authHeader.split(' ')[1]
  const decoded = verifyAccessToken(token)

  if (!decoded) {
    return res.status(401).json(apiErrorBody('Invalid token', 'INVALID_TOKEN'))
  }

  req.userId = decoded.userId
  req.username = decoded.username
  req.accountType = 'parent'

  void (async () => {
    try {
      const expectedVersion = decoded.ver ?? 0

      // 常见路径：一次查询同时拿到会话、账号版本和当前学生，避免 3 次串行查询。
      if (decoded.sid) {
        if (isAuthCacheEnabled()) {
          const cached = await readSessionCache(decoded.sid, decoded.userId)
          // A session cache hit without its version cache is not sufficient:
          // the version key can be evicted independently after logout-all or a
          // Redis partial failure. Fall through to the database in that case.
          if (cached.ver != null && cached.ver !== expectedVersion) {
            return res.status(401).json(apiErrorBody('Session revoked', 'SESSION_REVOKED'))
          }
          if (cached.ver != null && cached.session && cached.session.userId === decoded.userId) {
            req.userId = cached.session.userId
            req.sessionId = decoded.sid
            req.learnerId = cached.session.learnerId ?? undefined
            recordAccountActive(cached.session.userId)
            next()
            return
          }
        }

        const session = await prisma.authSession.findFirst({
          where: { id: decoded.sid, userId: decoded.userId, revokedAt: null },
          select: {
            id: true,
            user: {
              select: {
                id: true,
                tokenVersion: true,
                activeLearner: {
                  select: { id: true, accountId: true, archivedAt: true }
                }
              }
            }
          }
        })

        if (!session) {
          return res.status(401).json(apiErrorBody('Session revoked', 'SESSION_REVOKED'))
        }
        if (session.user.tokenVersion !== expectedVersion) {
          return res.status(401).json(apiErrorBody('Session revoked', 'SESSION_REVOKED'))
        }

        req.userId = session.user.id
        req.sessionId = session.id
        req.learnerId = await resolveActiveLearner(session.user.id, session.user.activeLearner)
        if (isAuthCacheEnabled()) {
          await Promise.all([
            writeSessionCache(session.id, session.user.id, req.learnerId ?? null),
            writeVersionCache(session.user.id, expectedVersion)
          ])
        }
        recordAccountActive(session.user.id)
        next()
        return
      }

      // 兼容没有 sid 的旧 token：不再做设备会话校验，只校验账号级 tokenVersion。
      if (isAuthCacheEnabled()) {
        const cached = await readUserCache(decoded.userId)
        if (cached != null && cached.ver === expectedVersion) {
          req.learnerId = cached.learnerId ?? undefined
          recordAccountActive(decoded.userId)
          next()
          return
        }
      }

      const user = await prisma.user.findUnique({
        where: { id: decoded.userId },
        select: {
          id: true,
          tokenVersion: true,
          activeLearner: {
            select: { id: true, accountId: true, archivedAt: true }
          }
        }
      })
      if (!user) {
        return res.status(401).json(apiErrorBody('Unauthorized', 'UNAUTHORIZED'))
      }
      if (user.tokenVersion !== expectedVersion) {
        return res.status(401).json(apiErrorBody('Session revoked', 'SESSION_REVOKED'))
      }

      req.learnerId = await resolveActiveLearner(user.id, user.activeLearner)
      if (isAuthCacheEnabled()) {
        await writeUserCache(user.id, expectedVersion, req.learnerId ?? null)
      }
      recordAccountActive(user.id)
      next()
    } catch {
      res.status(401).json(apiErrorBody('Unauthorized', 'UNAUTHORIZED'))
    }
  })()
}

export function studyUserId(req: Request): string {
  if (!req.learnerId) {
    const err = new Error('请先添加学生') as Error & { status: number }
    err.status = 409
    throw err
  }
  return req.learnerId
}
