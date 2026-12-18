import { beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => ({
  $queryRaw: vi.fn()
}))

const kvMock = vi.hoisted(() => ({
  countPresence: vi.fn(),
  countStudyingPresence: vi.fn(),
  kvPing: vi.fn()
}))

const boot = vi.hoisted(() => ({
  ready: true,
  startedAt: '2026-12-12T00:00:00.000Z',
  finishedAt: '2026-12-12T00:00:01.000Z' as string | null,
  errors: [] as string[]
}))

vi.mock('../prisma/client', () => ({ default: prismaMock }))
vi.mock('./kv.service', () => kvMock)
vi.mock('../bootstrap', () => ({ getBootState: () => boot }))

import { getOpsBoard, getOpsLive } from './ops-status.service'

const NOW = 1_700_000_000_000

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  boot.ready = true
  prismaMock.$queryRaw.mockResolvedValue([1])
  kvMock.kvPing.mockResolvedValue('ok')
  kvMock.countPresence.mockResolvedValue(4)
  kvMock.countStudyingPresence.mockResolvedValue({ english: 1, typing: 2, chinese: 1 })
})

describe('ops status', () => {
  it('reports the database down when the probe query fails', async () => {
    prismaMock.$queryRaw.mockRejectedValue(new Error('down'))
    const live = await getOpsLive()
    expect(live.database).toEqual({ ok: false, state: 'down' })
  })

  it('leaves the student site unconfigured until OPS_WEB_URL is set', async () => {
    const live = await getOpsLive()
    expect(live.web).toEqual({ ok: false, state: 'unconfigured' })
  })

  it('probes the student site when OPS_WEB_URL is set', async () => {
    vi.stubEnv('OPS_WEB_URL', 'http://web/')
    const fetchMock = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', fetchMock)
    const live = await getOpsLive()
    expect(live.web).toEqual({ ok: true, state: 'ok' })
    expect(fetchMock).toHaveBeenCalledWith('http://web/', expect.any(Object))
  })

  it('reports redis unconfigured when ping says so', async () => {
    kvMock.kvPing.mockResolvedValue('unconfigured')
    const live = await getOpsLive()
    expect(live.redis).toEqual({ ok: false, state: 'unconfigured' })
  })

  it('marks the API as still starting until bootstrap finishes', async () => {
    boot.ready = false
    const live = await getOpsLive()
    expect(live.starting).toBe(true)
    expect(live.api).toEqual({ ok: true, state: 'ok' })
  })

  it('reads student API readiness from OPS_API_URL instead of this process', async () => {
    vi.stubEnv('OPS_API_URL', 'http://api:3004/ready')
    boot.ready = true
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ error: 'starting' })
    })
    vi.stubGlobal('fetch', fetchMock)

    const live = await getOpsLive()

    expect(fetchMock).toHaveBeenCalledWith('http://api:3004/ready', expect.any(Object))
    expect(live.api).toEqual({ ok: true, state: 'ok' })
    expect(live.starting).toBe(true)
  })

  it('reports the student API down when OPS_API_URL cannot be reached', async () => {
    vi.stubEnv('OPS_API_URL', 'http://api:3004/ready')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')))

    const live = await getOpsLive()

    expect(live.api).toEqual({ ok: false, state: 'down' })
    expect(live.starting).toBe(false)
  })

  it('does not include login or study counts on the public probe', async () => {
    const live = await getOpsLive()
    expect(live).not.toHaveProperty('activeLogins')
    expect(live).not.toHaveProperty('studying')
  })

  it('counts learners who entered practice in the last 5 minutes', async () => {
    const board = await getOpsBoard(NOW)
    expect(board.activeLogins).toBe(4)
    expect(board.studying).toEqual({ english: 1, typing: 2, chinese: 1 })
  })

  it('returns null study counts when the presence count fails', async () => {
    kvMock.countStudyingPresence.mockResolvedValue(null)
    const board = await getOpsBoard(NOW)
    expect(board.studying).toBeNull()
  })
})
