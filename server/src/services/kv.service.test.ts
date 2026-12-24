import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  countPresence,
  kvDelete,
  kvGet,
  kvIncrWindow,
  kvMget,
  kvSet,
  kvTake,
  redisEnabled,
  resetKvMemory,
  countStudyingPresence,
  touchPresence,
  touchStudying
} from './kv.service'

beforeEach(() => {
  resetKvMemory()
})

describe('kv service (memory fallback)', () => {
  it('uses memory when REDIS_URL is absent', () => {
    expect(redisEnabled).toBe(false)
  })

  it('increments a fixed window', async () => {
    const first = await kvIncrWindow('test:key', 1_000)
    const second = await kvIncrWindow('test:key', 1_000)
    expect(first.count).toBe(1)
    expect(second.count).toBe(2)
    expect(second.resetAt).toBe(first.resetAt)
  })

  it('stores, reads and deletes JSON values', async () => {
    await kvSet('json:key', { a: 1 }, 1_000)
    expect(await kvGet<{ a: number }>('json:key')).toEqual({ a: 1 })
    await kvDelete('json:key')
    expect(await kvGet('json:key')).toBeNull()
  })

  it('reads multiple keys in one call', async () => {
    await kvSet('multi:a', { n: 1 }, 1_000)
    await kvSet('multi:c', 'plain', 1_000)
    expect(await kvMget<unknown>(['multi:a', 'multi:b', 'multi:c'])).toEqual([
      { n: 1 },
      null,
      'plain'
    ])
  })

  it('expires values', async () => {
    vi.useFakeTimers()
    await kvSet('expire:key', 'value', 100)
    expect(await kvGet('expire:key')).toBe('value')
    vi.advanceTimersByTime(101)
    expect(await kvGet('expire:key')).toBeNull()
    vi.useRealTimers()
  })

  it('takes a value once and deletes it', async () => {
    await kvSet('take:key', { a: 1 }, 1_000)
    expect(await kvTake<{ a: number }>('take:key')).toEqual({ a: 1 })
    expect(await kvTake('take:key')).toBeNull()
  })

  it('returns null when taking an expired value', async () => {
    vi.useFakeTimers()
    await kvSet('take:expired', 'value', 50)
    vi.advanceTimersByTime(51)
    expect(await kvTake('take:expired')).toBeNull()
    vi.useRealTimers()
  })
})

describe('presence', () => {
  it('counts distinct accounts touched within 5 minutes', async () => {
    await touchPresence('a', 1_000)
    await touchPresence('b', 1_000)
    expect(await countPresence(1_000)).toBe(2)
  })

  it('drops an account once the last touch is 5 minutes old', async () => {
    await touchPresence('a', 0)
    await touchPresence('b', 200_000)
    expect(await countPresence(300_000)).toBe(1)
  })

  it('keeps the earlier stamp when the same account is touched again inside 60 seconds', async () => {
    await touchPresence('a', 0)
    await touchPresence('a', 30_000)
    expect(await countPresence(300_000)).toBe(0)
  })
})

describe('studying presence', () => {
  it('counts a learner as soon as a practice session starts, before any answer', async () => {
    await touchStudying('learner', 'english', 0)
    expect(await countStudyingPresence(10_000)).toEqual({ english: 1, typing: 0, chinese: 0 })
  })

  it('drops the learner 5 minutes after the last practice request', async () => {
    await touchStudying('learner', 'typing', 0)
    expect(await countStudyingPresence(5 * 60 * 1000)).toEqual({ english: 0, typing: 0, chinese: 0 })
  })

  it('slides the window when practice continues after the throttle gap', async () => {
    await touchStudying('learner', 'english', 0)
    await touchStudying('learner', 'english', 70_000)
    expect(await countStudyingPresence(5 * 60 * 1000).then(row => row && row.english)).toBe(1)
  })
})
