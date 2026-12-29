import { PrismaClient } from '@prisma/client'

/** 2 核机器的默认连接池只有 5 条；并发高时请求都在等连接。可用 DATABASE_URL 的 connection_limit 覆盖。 */
const DEFAULT_CONNECTION_LIMIT = 10
const DEFAULT_POOL_TIMEOUT_SECONDS = 15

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
  transactionOptions: { maxWait: 10_000, timeout: 15_000 }
})

export default prisma
