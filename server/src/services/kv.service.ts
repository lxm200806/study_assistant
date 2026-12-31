import Redis from 'ioredis'

interface MemoryEntry {
  value: string
  expiresAt: number
}

const REDIS_URL = process.env.REDIS_URL?.trim()
const memory = new Map<string, MemoryEntry>()
const MAX_MEMORY_ENTRIES = Math.max(1_000, Number(process.env.KV_MEMORY_MAX_ENTRIES ?? 20_000))
const REDIS_CONNECT_COOLDOWN_MS = Math.max(250, Number(process.env.REDIS_CONNECT_COOLDOWN_MS ?? 2_000))
let redisCooldownUntil = 0
let redisProbe: Promise<Redis | null> | undefined
const MEMORY_PRUNE_INTERVAL_MS = 30_000
let lastMemoryPruneAt = 0

const client = REDIS_URL
  ? new Redis(REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 1_000,
      retryStrategy: () => null
    })
  : null

client?.on('error', error => {
  // Keep the log compact: Redis errors can otherwise flood stdout during an
  // outage and compete with the study requests for CPU and I/O.
  console.error('[kv] redis error:', error.message)
})

export const redisEnabled = Boolean(client)

async function readyClient(): Promise<Redis | null> {
  if (!client) return null
  if (client.status === 'ready') return client
  const now = Date.now()
  if (now < redisCooldownUntil) return null
  if (redisProbe) return redisProbe
  const probe = (async () => {
    try {
      if (client.status === 'wait') await client.connect()
      if (client.status === 'ready') return client
      redisCooldownUntil = Date.now() + REDIS_CONNECT_COOLDOWN_MS
      return null
    } catch {
      redisCooldownUntil = Date.now() + REDIS_CONNECT_COOLDOWN_MS
      return null
    }
  })()
  redisProbe = probe
  void probe.then(
    () => { if (redisProbe === probe) redisProbe = undefined },
    () => { if (redisProbe === probe) redisProbe = undefined }
  )
  return probe
}

function pruneMemory(now: number) {
  for (const [key, entry] of memory) {
    if (entry.expiresAt <= now) memory.delete(key)
  }
  while (memory.size > MAX_MEMORY_ENTRIES) {
    const oldest = memory.keys().next().value
    if (oldest === undefined) break
    memory.delete(oldest)
  }
  lastMemoryPruneAt = now
}

function maybePruneMemory(now = Date.now()) {
  if (now - lastMemoryPruneAt >= MEMORY_PRUNE_INTERVAL_MS || memory.size > MAX_MEMORY_ENTRIES) {
    pruneMemory(now)
  }
}

function setMemory(key: string, entry: MemoryEntry) {
  memory.delete(key)
  memory.set(key, entry)
  maybePruneMemory()
}

/** 固定窗口计数；Redis 不可用时退回进程内 Map。 */
export async function kvIncrWindow(
  key: string,
  windowMs: number
): Promise<{ count: number; resetAt: number }> {
  const now = Date.now()
  const redis = await readyClient()
  if (redis) {
    try {
      const count = await redis.incr(key)
      if (count === 1) await redis.pexpire(key, windowMs)
      const ttl = await redis.pttl(key)
      return { count, resetAt: now + Math.max(ttl, 0) }
    } catch {
      // fall through to memory
    }
  }

  maybePruneMemory(now)
  const existing = memory.get(key)
  if (!existing || existing.expiresAt <= now) {
    const resetAt = now + windowMs
    setMemory(key, { value: '1', expiresAt: resetAt })
    return { count: 1, resetAt }
  }
  const count = Number(existing.value) + 1
  setMemory(key, { value: String(count), expiresAt: existing.expiresAt })
  return { count, resetAt: existing.expiresAt }
}

function parseValue<T>(value: string | null | undefined): T | null {
  if (value == null) return null
  try {
    return JSON.parse(value) as T
  } catch {
    return value as unknown as T
  }
}

/** 一次取多个键；Redis 下用 MGET 合并往返，内存模式逐键读取。 */
export async function kvMget<T>(keys: string[]): Promise<Array<T | null>> {
  if (keys.length === 0) return []
  const redis = await readyClient()
  if (redis) {
    try {
      const values = await redis.mget(...keys)
      return values.map(value => parseValue<T>(value))
    } catch {
      // fall through
    }
  }
  maybePruneMemory()
  return keys.map(key => {
    const entry = memory.get(key)
    if (!entry) return null
    if (entry.expiresAt <= Date.now()) {
      memory.delete(key)
      return null
    }
    return parseValue<T>(entry.value)
  })
}

export async function kvGet<T>(key: string): Promise<T | null> {
  const redis = await readyClient()
  if (redis) {
    try {
      const value = await redis.get(key)
      return value ? (JSON.parse(value) as T) : null
    } catch {
      // fall through
    }
  }
  maybePruneMemory()
  const entry = memory.get(key)
  if (!entry) return null
  if (entry.expiresAt <= Date.now()) {
    memory.delete(key)
    return null
  }
  try {
    return JSON.parse(entry.value) as T
  } catch {
    return entry.value as T
  }
}

export async function kvSet(key: string, value: unknown, ttlMs: number): Promise<void> {
  const payload = JSON.stringify(value)
  const expiresAt = Date.now() + ttlMs
  const redis = await readyClient()
  if (redis) {
    try {
      await redis.set(key, payload, 'PX', ttlMs)
      return
    } catch {
      // fall through
    }
  }
  setMemory(key, { value: payload, expiresAt })
}

/** 自增计数键并返回自增后的值；Redis 不可用时退回进程内 Map。 */
export async function kvIncr(key: string): Promise<number> {
  const redis = await readyClient()
  if (redis) {
    try {
      return await redis.incr(key)
    } catch {
      // fall through
    }
  }
  const now = Date.now()
  const entry = memory.get(key)
  const current = entry && entry.expiresAt > now ? Number(entry.value) || 0 : 0
  const next = current + 1
  setMemory(key, { value: String(next), expiresAt: now + 10 * 365 * 86400 * 1000 })
  return next
}

/** 读取并立即删除（一次性消费）；Redis 下用 Lua 脚本保证原子性。 */
export async function kvTake<T>(key: string): Promise<T | null> {
  const redis = await readyClient()
  if (redis) {
    try {
      const value = (await redis.eval(
        "local v = redis.call('GET', KEYS[1]); if v then redis.call('DEL', KEYS[1]) end; return v",
        1,
        key
      )) as string | null
      return value ? (JSON.parse(value) as T) : null
    } catch {
      // fall through
    }
  }
  maybePruneMemory()
  const entry = memory.get(key)
  if (!entry) return null
  memory.delete(key)
  if (entry.expiresAt <= Date.now()) return null
  try {
    return JSON.parse(entry.value) as T
  } catch {
    return entry.value as T
  }
}

export async function kvDelete(key: string): Promise<void> {
  const redis = await readyClient()
  if (redis) {
    try {
      await redis.del(key)
    } catch {
      // ignore
    }
  }
  memory.delete(key)
}

/** 近 5 分钟内有过鉴权活动的账号。同一账号 60 秒内只记一次。 */
const PRESENCE_KEY = 'ops:presence'
const PRESENCE_WINDOW_MS = 5 * 60 * 1000
const PRESENCE_TOUCH_MS = 60 * 1000
const presence = new Map<string, number>()
const presenceTouched = new Map<string, number>()

function prunePresence(now: number) {
  for (const [id, seen] of presence) {
    if (now - seen >= PRESENCE_WINDOW_MS) presence.delete(id)
  }
  for (const [id, touched] of presenceTouched) {
    if (now - touched >= PRESENCE_WINDOW_MS) presenceTouched.delete(id)
  }
}

export async function touchPresence(userId: string, now = Date.now()): Promise<void> {
  const touched = presenceTouched.get(userId)
  if (touched != null && now - touched < PRESENCE_TOUCH_MS) return
  presenceTouched.set(userId, now)
  if (presenceTouched.size > MAX_MEMORY_ENTRIES) prunePresence(now)

  const redis = await readyClient()
  if (redis) {
    try {
      await redis.zadd(PRESENCE_KEY, now, userId)
      await redis.zremrangebyscore(PRESENCE_KEY, 0, now - PRESENCE_WINDOW_MS)
      return
    } catch {
      // 退回本进程内存
    }
  }
  presence.set(userId, now)
  if (presence.size > MAX_MEMORY_ENTRIES) prunePresence(now)
}

export async function countPresence(now = Date.now()): Promise<number | null> {
  const redis = await readyClient()
  if (redis) {
    try {
      await redis.zremrangebyscore(PRESENCE_KEY, 0, now - PRESENCE_WINDOW_MS)
      return await redis.zcard(PRESENCE_KEY)
    } catch {
      return null
    }
  }
  if (redisEnabled) return null
  prunePresence(now)
  return presence.size
}

export async function kvPing(): Promise<'ok' | 'down' | 'unconfigured'> {
  if (!redisEnabled) return 'unconfigured'
  const redis = await readyClient()
  if (!redis) return 'down'
  try {
    const reply = await redis.ping()
    return reply === 'PONG' ? 'ok' : 'down'
  } catch {
    return 'down'
  }
}

/** 测试/运维使用。 */
export type StudyKind = 'english' | 'typing' | 'chinese'

const STUDY_KINDS: StudyKind[] = ['english', 'typing', 'chinese']
const studyingSeen = new Map<string, number>()
const studyingTouched = new Map<string, number>()

function studyingKey(kind: StudyKind, learnerId: string) {
  return `${kind}:${learnerId}`
}

/** 进入练习或交过题后记一笔。60 秒内不重复写，但下一次写入会把 5 分钟窗口往后推。 */
export async function touchStudying(learnerId: string, kind: StudyKind, now = Date.now()): Promise<void> {
  const key = studyingKey(kind, learnerId)
  const touched = studyingTouched.get(key)
  if (touched != null && now - touched < PRESENCE_TOUCH_MS) return
  studyingTouched.set(key, now)
  if (studyingTouched.size > MAX_MEMORY_ENTRIES) {
    for (const [touchedKey, touchedAt] of studyingTouched) {
      if (now - touchedAt >= PRESENCE_WINDOW_MS) studyingTouched.delete(touchedKey)
      if (studyingTouched.size <= MAX_MEMORY_ENTRIES) break
    }
  }

  const redis = await readyClient()
  if (redis) {
    try {
      const redisKey = `ops:studying:${kind}`
      await redis.zadd(redisKey, now, learnerId)
      await redis.zremrangebyscore(redisKey, 0, now - PRESENCE_WINDOW_MS)
      return
    } catch {
      // 退回本进程内存
    }
  }
  studyingSeen.set(key, now)
  if (studyingSeen.size > MAX_MEMORY_ENTRIES) {
    for (const [seenKey, seenAt] of studyingSeen) {
      if (now - seenAt >= PRESENCE_WINDOW_MS) studyingSeen.delete(seenKey)
      if (studyingSeen.size <= MAX_MEMORY_ENTRIES) break
    }
  }
}

export async function countStudyingPresence(now = Date.now()): Promise<{ english: number; typing: number; chinese: number } | null> {
  const redis = await readyClient()
  if (redis) {
    try {
      const counts = await Promise.all(STUDY_KINDS.map(async kind => {
        const redisKey = `ops:studying:${kind}`
        await redis.zremrangebyscore(redisKey, 0, now - PRESENCE_WINDOW_MS)
        return redis.zcard(redisKey)
      }))
      return { english: counts[0], typing: counts[1], chinese: counts[2] }
    } catch {
      return null
    }
  }
  if (redisEnabled) return null
  const totals = { english: 0, typing: 0, chinese: 0 }
  for (const [key, seen] of studyingSeen) {
    if (now - seen >= PRESENCE_WINDOW_MS) {
      studyingSeen.delete(key)
      continue
    }
    const kind = key.slice(0, key.indexOf(':')) as StudyKind
    totals[kind] += 1
  }
  return totals
}

export function noteStudying(learnerId: string, kind: StudyKind) {
  void touchStudying(learnerId, kind).catch(() => undefined)
}

export function resetKvMemory(): void {
  memory.clear()
  presence.clear()
  presenceTouched.clear()
  studyingSeen.clear()
  studyingTouched.clear()
}
