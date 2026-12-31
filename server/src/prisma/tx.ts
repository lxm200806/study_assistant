import { Prisma } from '@prisma/client'
import prisma from './client'
import { studyTxFailed, timedStudyTx, type StudyOperation } from './tx-metrics'
import { studyGate } from './study-gate'

export function isRetryableTxError(error: unknown): boolean {
  const err = error as { code?: unknown; meta?: { code?: unknown } } | null
  if (!err || typeof err !== 'object') return false
  // P2034：串行化事务写冲突/死锁；P2002：并发首次创建同一行
  if (err.code === 'P2034' || err.code === 'P2002') return true
  // raw SQL 在 Serializable 事务里冲突时 Prisma 报 P2010，底层 Postgres 码在 meta.code：
  // 40001 串行化失败、40P01 死锁。
  return err.code === 'P2010' && (err.meta?.code === '40001' || err.meta?.code === '40P01')
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/** 前台答题和交卷必须可靠提交。最多 6 次（退避合计 465–585ms），惰性结算不增加尝试。 */
export function runStudyWrite<T>(
  operation: 'practice' | 'typing' | 'complete',
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  learnerId?: string,
  resourceKey?: string
): Promise<T> {
  const attempts = operation === 'complete' ? 4 : 3
  return runSerializable(fn, attempts, operation, learnerId, resourceKey)
}

/**
 * 以 Serializable 隔离级别运行事务，冲突时带退避与抖动重试（避免高并发下同时重试再次撞车）。
 * 用于「读-改-写」型统计，避免并发请求互相覆盖或重复累加。
 */
export async function runSerializable<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  attempts = 4,
  operation?: StudyOperation,
  learnerId?: string,
  resourceKey?: string
): Promise<T> {
  let lastError: unknown
  // 必须提交的前台事务连续冲突两次后，改为独占重试，不再空等退避。
  const guarded = (attempt: number) => !!operation && attempts > 2 && attempt >= 2
  for (let attempt = 0; attempt < attempts; attempt++) {
    const queuedAt = performance.now()
    if (operation) await studyGate.enter(resourceKey || learnerId, guarded(attempt))
    try {
      const work = operation ? timedStudyTx(operation, attempt > 0, fn, queuedAt) : fn
      return await prisma.$transaction(work, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable
      })
    } catch (error) {
      lastError = error
      if (!isRetryableTxError(error) || attempt === attempts - 1) {
        if (operation) studyTxFailed(operation)
        throw error
      }
    } finally {
      if (operation) studyGate.leave(resourceKey || learnerId)
    }
    if (!guarded(attempt + 1)) await sleep(15 * 2 ** attempt + Math.floor(Math.random() * 25))
  }
  throw lastError
}
