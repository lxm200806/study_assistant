import { kvDelete, kvGet, kvMget, kvSet } from './kv.service'

/**
 * 鉴权结果短缓存。
 *
 * 生产环境建议配置 REDIS_URL，让多进程/多实例共享缓存；
 * 未配置时退化为进程内内存缓存，语义正确但只对当前进程生效。
 * NODE_ENV=test 时关闭，避免集成测试之间互相污染。
 */
function sessionTtlMs(): number {
  return Math.max(0, Number(process.env.AUTH_SESSION_CACHE_TTL_MS ?? 30_000))
}

function versionTtlMs(): number {
  return Math.max(0, Number(process.env.AUTH_VERSION_CACHE_TTL_MS ?? 300_000))
}

/** 每次调用读取环境变量，便于测试覆盖；NODE_ENV=test 默认关闭。 */
export function isAuthCacheEnabled(): boolean {
  return process.env.NODE_ENV !== 'test' && sessionTtlMs() > 0 && versionTtlMs() > 0
}

export interface CachedSession {
  userId: string
  learnerId: string | null
}

export interface CachedUser {
  ver: number
  learnerId: string | null
}

interface CachedVersion {
  ver: number
}

function sessionKey(sessionId: string): string {
  return `auth:sess:${sessionId}`
}

function versionKey(userId: string): string {
  return `auth:ver:${userId}`
}

function userKey(userId: string): string {
  return `auth:user:${userId}`
}

function toVersion(raw: unknown): number | null {
  if (raw == null || typeof raw !== 'object') return null
  const ver = (raw as { ver?: unknown }).ver
  return typeof ver === 'number' && Number.isFinite(ver) ? ver : null
}

/**
 * 读取会话缓存和账号当前 tokenVersion。
 * 版本号用于让「退出所有设备 / 修改密码」立即生效：
 * 版本变化后旧 access token 的 ver 对不上，直接 401。
 */
export async function readSessionCache(
  sessionId: string,
  userId: string
): Promise<{ session: CachedSession | null; ver: number | null }> {
  if (!isAuthCacheEnabled()) return { session: null, ver: null }
  const [rawSession, rawVersion] = await kvMget<unknown>([sessionKey(sessionId), versionKey(userId)])
  const session =
    rawSession != null &&
    typeof rawSession === 'object' &&
    typeof (rawSession as CachedSession).userId === 'string'
      ? (rawSession as CachedSession)
      : null
  return { session, ver: toVersion(rawVersion) }
}

export async function writeSessionCache(
  sessionId: string,
  userId: string,
  learnerId: string | null
): Promise<void> {
  if (!isAuthCacheEnabled()) return
  const payload: CachedSession = { userId, learnerId }
  await kvSet(sessionKey(sessionId), payload, sessionTtlMs())
}

export async function writeVersionCache(userId: string, ver: number): Promise<void> {
  if (!isAuthCacheEnabled()) return
  const payload: CachedVersion = { ver }
  await kvSet(versionKey(userId), payload, versionTtlMs())
}

/** 单设备登出：删除该会话缓存，下一次请求回源数据库确认已撤销。 */
export async function dropSessionCache(sessionId: string | undefined): Promise<void> {
  if (!isAuthCacheEnabled() || !sessionId) return
  await kvDelete(sessionKey(sessionId))
}

/** 兼容没有 sid 的旧 token：缓存 tokenVersion 与当前学生。 */
export async function readUserCache(userId: string): Promise<CachedUser | null> {
  if (!isAuthCacheEnabled()) return null
  const raw = await kvGet<Partial<CachedUser>>(userKey(userId))
  if (raw == null || typeof raw !== 'object') return null
  if (typeof raw.ver !== 'number' || !Number.isFinite(raw.ver)) return null
  return {
    ver: raw.ver,
    learnerId: typeof raw.learnerId === 'string' ? raw.learnerId : null
  }
}

export async function writeUserCache(
  userId: string,
  ver: number,
  learnerId: string | null
): Promise<void> {
  if (!isAuthCacheEnabled()) return
  const payload: CachedUser = { ver, learnerId }
  await kvSet(userKey(userId), payload, sessionTtlMs())
}

export async function dropUserCache(userId: string | undefined): Promise<void> {
  if (!isAuthCacheEnabled() || !userId) return
  await kvDelete(userKey(userId))
}
