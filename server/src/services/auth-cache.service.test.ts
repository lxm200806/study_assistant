import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  dropSessionCache,
  dropUserCache,
  isAuthCacheEnabled,
  readSessionCache,
  readUserCache,
  writeSessionCache,
  writeUserCache,
  writeVersionCache
} from './auth-cache.service'
import { resetKvMemory } from './kv.service'

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('AUTH_SESSION_CACHE_TTL_MS', '30000')
  vi.stubEnv('AUTH_VERSION_CACHE_TTL_MS', '300000')
  resetKvMemory()
})

afterEach(() => {
  vi.unstubAllEnvs()
  resetKvMemory()
})

describe('auth cache', () => {
  it('caches session + token version for the sid path', async () => {
    expect(isAuthCacheEnabled()).toBe(true)

    await writeSessionCache('sid-1', 'user-1', 'learner-1')
    await writeVersionCache('user-1', 3)

    const cached = await readSessionCache('sid-1', 'user-1')
    expect(cached.session).toEqual({ userId: 'user-1', learnerId: 'learner-1' })
    expect(cached.ver).toBe(3)
  })

  it('drops a single session cache on logout but keeps the version', async () => {
    await writeSessionCache('sid-2', 'user-2', null)
    await writeVersionCache('user-2', 1)

    await dropSessionCache('sid-2')

    const cached = await readSessionCache('sid-2', 'user-2')
    expect(cached.session).toBeNull()
    expect(cached.ver).toBe(1)
  })

  it('refreshes the version cache after logout-all', async () => {
    await writeVersionCache('user-3', 1)
    await writeVersionCache('user-3', 2)
    expect((await readSessionCache('missing', 'user-3')).ver).toBe(2)
  })

  it('supports the legacy no-sid user cache', async () => {
    await writeUserCache('user-4', 5, 'learner-4')
    expect(await readUserCache('user-4')).toEqual({ ver: 5, learnerId: 'learner-4' })

    await dropUserCache('user-4')
    expect(await readUserCache('user-4')).toBeNull()
  })

  it('is disabled in the default test environment', () => {
    vi.unstubAllEnvs()
    expect(isAuthCacheEnabled()).toBe(false)
  })
})
