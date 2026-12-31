import { PrismaClient } from '@prisma/client'

/** Conservative defaults for a small server; DATABASE_URL can override them. */
const DEFAULT_CONNECTION_LIMIT = Math.max(2, Number(process.env.DB_POOL_CONNECTION_LIMIT ?? 10))
const DEFAULT_POOL_TIMEOUT_SECONDS = Math.max(2, Number(process.env.DB_POOL_TIMEOUT_SECONDS ?? 15))
const TX_MAX_WAIT_MS = Math.max(1_000, Number(process.env.DB_TX_MAX_WAIT_MS ?? 10_000))
const TX_TIMEOUT_MS = Math.max(TX_MAX_WAIT_MS, Number(process.env.DB_TX_TIMEOUT_MS ?? 15_000))

export const databaseRuntimeConfig = {
  connectionLimit: DEFAULT_CONNECTION_LIMIT,
  poolTimeoutSeconds: DEFAULT_POOL_TIMEOUT_SECONDS,
  txMaxWaitMs: TX_MAX_WAIT_MS,
  txTimeoutMs: TX_TIMEOUT_MS
}

function withPoolDefaults(url: string): string {
  try {
    const parsed = new URL(url)
    if (!parsed.searchParams.has('connection_limit')) {
      parsed.searchParams.set('connection_limit', String(DEFAULT_CONNECTION_LIMIT))
    }
    if (!parsed.searchParams.has('pool_timeout')) {
      parsed.searchParams.set('pool_timeout', String(DEFAULT_POOL_TIMEOUT_SECONDS))
    }
    return parsed.toString()
  } catch {
    return url
  }
}

const datasourceUrl = process.env.DATABASE_URL ? withPoolDefaults(process.env.DATABASE_URL) : undefined

const prisma = new PrismaClient({
  ...(datasourceUrl ? { datasourceUrl } : {}),
  // 并发时段里排队等事务开始的时间会超过默认 2s，导致大量 500；放宽等待，执行超时也一并放宽。
  transactionOptions: { maxWait: TX_MAX_WAIT_MS, timeout: TX_TIMEOUT_MS }
})

export default prisma
