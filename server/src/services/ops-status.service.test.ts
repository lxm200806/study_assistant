import { beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  trainingRecord: { groupBy: vi.fn() },
  dailyWordReview: { groupBy: vi.fn() },
  articleSentenceCard: { groupBy: vi.fn() },
  chineseReviewLog: { groupBy: vi.fn() }
}))

const kvMock = vi.hoisted(() => ({
  countPresence: vi.fn(),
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
const WINDOW_MS = 5 * 60 * 1000

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  boot.ready = true
  prismaMock.$queryRaw.mockResolvedValue([1])
  kvMock.kvPing.mockResolvedValue('ok')
  kvMock.countPresence.mockResolvedValue(4)
  prismaMock.trainingRecord.groupBy.mockResolvedValue([{ learnerId: 'l1' }])
  prismaMock.dailyWordReview.groupBy.mockResolvedValue([
    { learnerId: 'l1' },
    { learnerId: 'l2' }
  ])
  prismaMock.articleSentenceCard.groupBy.mockResolvedValue([{ learnerId: 'l2' }])
  prismaMock.chineseReviewLog.groupBy.mockResolvedValue([{ learnerId: 'l3' }])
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

  it('does not include login or study counts on the public probe', async () => {
    const live = await getOpsLive()
    expect(live).not.toHaveProperty('activeLogins')
    expect(live).not.toHaveProperty('studying')
  })

  it('counts distinct learners practicing in the last 5 minutes', async () => {
    const board = await getOpsBoard(NOW)
    expect(board.activeLogins).toBe(4)
    expect(board.studying).toEqual({ english: 1, typing: 2, chinese: 1 })
    expect(prismaMock.chineseReviewLog.groupBy).toHaveBeenCalledWith({
      by: ['learnerId'],
      where: {
        createdAt: { gte: new Date(NOW - WINDOW_MS) },
        point: { questionType: 'dictation' }
      }
    })
  })

  it('returns null study counts when the queries fail', async () => {
    prismaMock.trainingRecord.groupBy.mockRejectedValue(new Error('down'))
    const board = await getOpsBoard(NOW)
    expect(board.studying).toBeNull()
  })
})
