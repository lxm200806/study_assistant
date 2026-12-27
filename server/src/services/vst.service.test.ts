import { beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => {
  const tx = {
    vstSession: { updateMany: vi.fn() },
    trainingRecord: { create: vi.fn() },
    vocabularyStat: { upsert: vi.fn() }
  }
  return {
    vstSession: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      updateMany: vi.fn()
    },
    vocabulary: { findMany: vi.fn() },
    $transaction: vi.fn(),
    tx
  }
})

vi.mock('../prisma/client', () => ({ default: prismaMock }))

import {
  VstAnswerConflictError,
  VstSessionNotFoundError,
  abandonVstSession,
  getActiveVstSession,
  getVstSession,
  listVstSessions,
  recordVstAnswer,
  startVstSession
} from './vst.service'

/** seeded RNG（测试确定性）。 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const rnd = mulberry32(2026)

/** 模拟会话行（create 捕获 data，updateMany 按 answeredCount 乐观锁写回）。 */
interface FakeRow {
  id: string
  learnerId: string
  mode: string
  flow: string
  status: string
  total: number
  currentBand: number
  wrongStreak: number
  answeredCount: number
  questions: Record<string, unknown>[]
  answers: Record<string, unknown>[]
  score: number
  radar: Record<string, unknown>
  finishedAt: Date | null
  createdAt: Date
  updatedAt: Date
}
let store: FakeRow | null = null

beforeEach(() => {
  vi.clearAllMocks()
  store = null

  prismaMock.vstSession.create.mockImplementation(async ({ data }) => {
    store = {
      id: 'sess-1',
      learnerId: data.learnerId,
      mode: data.mode,
      flow: data.flow,
      status: data.status,
      total: data.total,
      currentBand: data.currentBand,
      wrongStreak: data.wrongStreak,
      answeredCount: data.answeredCount,
      questions: data.questions as Record<string, unknown>[],
      answers: data.answers as Record<string, unknown>[],
      score: data.score,
      radar: data.radar as Record<string, unknown>,
      finishedAt: null,
      createdAt: new Date('2026-12-23T00:00:00Z'),
      updatedAt: new Date('2026-12-23T00:00:00Z')
    }
    return store
  })

  prismaMock.vstSession.findFirst.mockImplementation(async ({ where }) =>
    store &&
    store.learnerId === where.learnerId &&
    (where.id == null || store.id === where.id) &&
    (where.status == null || store.status === where.status)
      ? store
      : null
  )
  prismaMock.vstSession.updateMany.mockImplementation(async ({ where, data }) => {
    if (
      store &&
      store.learnerId === where.learnerId &&
      (where.id == null || store.id === where.id) &&
      (where.status == null || store.status === where.status)
    ) {
      Object.assign(store, data)
      return { count: 1 }
    }
    return { count: 0 }
  })
  prismaMock.vstSession.count.mockResolvedValue(0)
  prismaMock.vstSession.findMany.mockResolvedValue([])

  // 池 100% 在库：word 原文 → id-<word>（senseKey ''）
  prismaMock.vocabulary.findMany.mockImplementation(async ({ where }) =>
    (where.word.in as string[]).map(w => ({ word: w, id: `id-${w}`, senseKey: '' }))
  )

  prismaMock.tx.vstSession.updateMany.mockImplementation(async ({ where, data }) => {
    if (
      store &&
      store.id === where.id &&
      store.learnerId === where.learnerId &&
      store.status === where.status &&
      store.answeredCount === where.answeredCount
    ) {
      Object.assign(store, data)
      store.updatedAt = new Date()
      return { count: 1 }
    }
    return { count: 0 }
  })
  prismaMock.tx.trainingRecord.create.mockResolvedValue({ id: 'rec-1' })
  prismaMock.tx.vocabularyStat.upsert.mockResolvedValue({})
  prismaMock.$transaction.mockImplementation(async (fn: (tx: typeof prismaMock.tx) => Promise<unknown>) => fn(prismaMock.tx))
})

describe('startVstSession', () => {
  it('classic：一次抽满 40 题，每带 8 题、词唯一、选项完整', async () => {
    const session = await startVstSession('learner-1', { mode: 'reading', flow: 'classic' }, rnd)

    expect(session.status).toBe('active')
    expect(session.total).toBe(40)
    expect(session.currentBand).toBe(0)
    expect(session.questions).toHaveLength(40)
    expect(session.answers).toHaveLength(0)
    expect(session.radar.score).toBe(0)

    const byBand = new Map<number, number>()
    const words = new Set<string>()
    for (const q of session.questions) {
      byBand.set(q.band, (byBand.get(q.band) || 0) + 1)
      expect(words.has(q.word)).toBe(false)
      words.add(q.word)
      expect(q.options).toHaveLength(4)
      expect(new Set(q.options).size).toBe(4)
      expect(q.options[q.correctOption]).toBe(q.meaningZh)
      expect(q.wordId).toBe(`id-${q.word}`)
      expect(q.index).toBe(session.questions.indexOf(q))
    }
    expect([...byBand.entries()].sort((a, b) => a[0] - b[0])).toEqual([
      [1, 8],
      [2, 8],
      [3, 8],
      [4, 8],
      [5, 8]
    ])
    expect(prismaMock.vstSession.create).toHaveBeenCalledTimes(1)
  })

  it('cat：只抽 band3 首题，currentBand 3', async () => {
    const session = await startVstSession('learner-1', { mode: 'listening', flow: 'cat' }, rnd)

    expect(session.flow).toBe('cat')
    expect(session.mode).toBe('listening')
    expect(session.total).toBe(30)
    expect(session.currentBand).toBe(3)
    expect(session.questions).toHaveLength(1)
    expect(session.questions[0].band).toBe(3)
    expect(session.questions[0].options).toHaveLength(4)
  })

  it('id 解析失败的同批词顺延下一候选（首批整批未解析也不缺题）', async () => {
    // 第一次 resolveWordIds（classic band1 首批 20 词）全部解析失败
    prismaMock.vocabulary.findMany.mockResolvedValueOnce([])

    const session = await startVstSession('learner-1', { mode: 'reading', flow: 'classic' }, rnd)

    expect(session.questions).toHaveLength(40)
    for (const q of session.questions) {
      expect(q.wordId).toMatch(/^id-/)
    }
    // 首批被跳过 → 后续批次正常解析
    expect(prismaMock.vocabulary.findMany.mock.calls.length).toBeGreaterThan(1)
  })
})

describe('getVstSession', () => {
  it('查回会话并解析 Json 字段', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'cat' }, rnd)

    const session = await getVstSession('learner-1', 'sess-1')
    expect(session.id).toBe('sess-1')
    expect(session.questions).toHaveLength(1)
    expect(session.radar).toEqual({ score: 0, bands: expect.any(Array) })
  })

  it('不存在或他人会话 → VstSessionNotFoundError', async () => {
    await expect(getVstSession('learner-1', 'sess-1')).rejects.toThrow(VstSessionNotFoundError)
    await startVstSession('learner-1', { mode: 'reading', flow: 'cat' }, rnd)
    await expect(getVstSession('learner-2', 'sess-1')).rejects.toThrow(VstSessionNotFoundError)
  })
})

describe('recordVstAnswer', () => {
  it('cat 答对：升带 + 落 TrainingRecord/VocabularyStat + 抽下一题', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'cat' }, rnd)
    const q0 = store!.questions[0] as unknown as { word: string; wordId: string; correctOption: number; band: number }

    const result = await recordVstAnswer(
      'learner-1',
      'sess-1',
      { index: 0, optionIndex: q0.correctOption },
      rnd
    )

    expect(result.isCorrect).toBe(true)
    expect(result.word).toBe(q0.word)
    expect(result.band).toBe(3)
    expect(result.correctOption).toBe(q0.correctOption)
    expect(result.answeredCount).toBe(1)
    expect(result.finished).toBe(false)
    expect(result.currentBand).toBe(4)
    expect(result.wrongStreak).toBe(0)
    expect(result.score).toBeNull()
    expect(result.radar).toBeNull()
    expect(result.nextQuestion).not.toBeNull()
    expect(result.nextQuestion!.band).toBe(4)

    // 会话已推进：题序 2 条、作答 1 条
    expect(store!.questions).toHaveLength(2)
    expect(store!.answers).toHaveLength(1)
    expect(store!.currentBand).toBe(4)
    expect(store!.answeredCount).toBe(1)

    expect(prismaMock.tx.trainingRecord.create).toHaveBeenCalledWith({
      data: { learnerId: 'learner-1', wordId: q0.wordId, type: 'vst', isCorrect: true }
    })
    expect(prismaMock.tx.vocabularyStat.upsert).toHaveBeenCalledWith({
      where: { learnerId_wordId_type: { learnerId: 'learner-1', wordId: q0.wordId, type: 'vst' } },
      create: expect.objectContaining({ practiceCount: 1, correctCount: 1 }),
      update: expect.objectContaining({ lastPractice: expect.any(Date) })
    })

    // 雷达：band3 已答 1 对 → (1+0.5)/(1+1)=0.75；band1/2 低于最低已答带 → 1.0
    const radar = store!.radar as { score: number; bands: { band: number; acc: number; asked: number }[] }
    const byBand = Object.fromEntries(radar.bands.map(b => [b.band, b]))
    expect(byBand[3].acc).toBe(0.75)
    expect(byBand[1].acc).toBe(1)
    expect(byBand[4].acc).toBe(0)
  })

  it('cat 两连错：停带 completed，出估分，不再抽题', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'cat' }, rnd)

    const first = await recordVstAnswer(
      'learner-1',
      'sess-1',
      { index: 0, optionIndex: (store!.questions[0] as { correctOption: number }).correctOption === 0 ? 1 : 0 },
      rnd
    )
    expect(first.isCorrect).toBe(false)
    expect(first.currentBand).toBe(2)
    expect(first.nextQuestion).not.toBeNull()
    expect(first.finished).toBe(false)

    const second = await recordVstAnswer(
      'learner-1',
      'sess-1',
      { index: 1, optionIndex: (store!.questions[1] as { correctOption: number }).correctOption === 0 ? 1 : 0 },
      rnd
    )

    expect(second.isCorrect).toBe(false)
    expect(second.finished).toBe(true)
    expect(second.currentBand).toBe(1)
    expect(second.wrongStreak).toBe(2)
    expect(second.nextQuestion).toBeNull()
    expect(second.score).not.toBeNull()
    expect(second.radar).not.toBeNull()
    expect(store!.status).toBe('completed')
    expect(store!.finishedAt).toBeInstanceOf(Date)
    expect(store!.questions).toHaveLength(2) // 未再抽第 3 题
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(2)
  })

  it('classic 答满 40 题 completed，每带 asked 8', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'classic' }, rnd)

    let result
    for (let i = 0; i < 40; i++) {
      const q = store!.questions[i] as { correctOption: number }
      // 前 39 题答对，最后一题答错（验证 mixed 路径）
      const optionIndex = i === 39 ? (q.correctOption === 0 ? 1 : 0) : q.correctOption
      result = await recordVstAnswer('learner-1', 'sess-1', { index: i, optionIndex }, rnd)
    }

    expect(result!.finished).toBe(true)
    expect(result!.answeredCount).toBe(40)
    expect(result!.score).not.toBeNull()
    expect(store!.status).toBe('completed')

    const radar = store!.radar as { bands: { band: number; asked: number; correct: number }[] }
    for (const b of radar.bands) {
      expect(b.asked).toBe(8)
      expect(b.correct).toBe(b.band === 5 ? 7 : 8)
    }
    // 无 CAT 抽题 → 题序保持 40
    expect(store!.questions).toHaveLength(40)
  })

  it('classic 前两题连错也不提前结束，仍答满 40 题（连错停只属于 CAT）', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'classic' }, rnd)

    let result
    for (let i = 0; i < 40; i++) {
      const q = store!.questions[i] as { correctOption: number }
      const wrong = i < 2
      const optionIndex = wrong ? (q.correctOption === 0 ? 1 : 0) : q.correctOption
      result = await recordVstAnswer('learner-1', 'sess-1', { index: i, optionIndex }, rnd)
      if (i === 1) {
        expect(result.finished).toBe(false)
        expect(result.answeredCount).toBe(2)
        expect(result.wrongStreak).toBe(2)
        expect(result.currentBand).toBe(0)
        expect(result.nextQuestion).toBeNull()
        expect(result.score).toBeNull()
        expect(store!.status).toBe('active')
      }
    }

    expect(result!.finished).toBe(true)
    expect(result!.answeredCount).toBe(40)
    expect(result!.score).not.toBeNull()
    expect(store!.status).toBe('completed')

    const radar = store!.radar as { bands: { band: number; asked: number; correct: number }[] }
    for (const b of radar.bands) {
      expect(b.asked).toBe(8)
      expect(b.correct).toBe(b.band === 1 ? 6 : 8)
    }
  })

  it('会话已结束 → 409', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'cat' }, rnd)
    store!.status = 'completed'

    await expect(
      recordVstAnswer('learner-1', 'sess-1', { index: 0, optionIndex: 0 }, rnd)
    ).rejects.toThrow(VstAnswerConflictError)
    await expect(
      recordVstAnswer('learner-1', 'sess-1', { index: 0, optionIndex: 0 }, rnd)
    ).rejects.toThrow('会话已结束')
  })

  it('index 不等于 answeredCount → 409', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'cat' }, rnd)

    await expect(
      recordVstAnswer('learner-1', 'sess-1', { index: 5, optionIndex: 0 }, rnd)
    ).rejects.toThrow(VstAnswerConflictError)
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
  })

  it('optionIndex 越界 → 409', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'cat' }, rnd)

    await expect(
      recordVstAnswer('learner-1', 'sess-1', { index: 0, optionIndex: 9 }, rnd)
    ).rejects.toThrow('选项不存在')
  })

  it('乐观锁未认领（answeredCount 已变）→ 409', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'cat' }, rnd)
    prismaMock.tx.vstSession.updateMany.mockResolvedValueOnce({ count: 0 })

    await expect(
      recordVstAnswer('learner-1', 'sess-1', { index: 0, optionIndex: 0 }, rnd)
    ).rejects.toThrow('答题进度已变化，请刷新重试')
    expect(prismaMock.tx.trainingRecord.create).not.toHaveBeenCalled()
  })
})

describe('session resume / history', () => {
  it('getActiveVstSession: 只返回当前 learner 的 active 会话', async () => {
    expect(await getActiveVstSession('learner-1')).toBeNull()
    await startVstSession('learner-1', { mode: 'reading', flow: 'cat' }, rnd)

    const active = await getActiveVstSession('learner-1')
    expect(active?.id).toBe('sess-1')
    expect(active?.status).toBe('active')
    expect(await getActiveVstSession('learner-2')).toBeNull()
  })

  it('开新会话会把旧的 active 会话标记为 abandoned', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'cat' }, rnd)
    await startVstSession('learner-1', { mode: 'listening', flow: 'classic' }, rnd)

    expect(prismaMock.vstSession.updateMany).toHaveBeenCalledWith({
      where: { learnerId: 'learner-1', status: 'active' },
      data: { status: 'abandoned' }
    })
    expect(store!.status).toBe('active')
  })

  it('listVstSessions: 返回摘要与正确题数，支持 status/limit', async () => {
    prismaMock.vstSession.count.mockResolvedValueOnce(2)
    prismaMock.vstSession.findMany.mockResolvedValueOnce([
      {
        id: 'sess-2',
        mode: 'reading',
        flow: 'classic',
        status: 'completed',
        total: 40,
        answeredCount: 40,
        score: 3200,
        answers: [{ isCorrect: true }, { isCorrect: false }, { isCorrect: true }],
        createdAt: new Date('2026-12-24T00:00:00Z'),
        finishedAt: new Date('2026-12-24T00:10:00Z')
      }
    ])

    const result = await listVstSessions('learner-1', { status: 'completed', limit: 5 })
    expect(prismaMock.vstSession.count).toHaveBeenCalledWith({
      where: { learnerId: 'learner-1', status: 'completed' }
    })
    expect(prismaMock.vstSession.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 5, orderBy: { createdAt: 'desc' } })
    )
    expect(result.total).toBe(2)
    expect(result.items[0]).toMatchObject({
      id: 'sess-2',
      correctCount: 2,
      answeredCount: 40,
      score: 3200,
      status: 'completed'
    })
  })

  it('abandonVstSession: active → abandoned；completed → 409；不存在 → 404', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'cat' }, rnd)
    const abandoned = await abandonVstSession('learner-1', 'sess-1')
    expect(abandoned.status).toBe('abandoned')

    store!.status = 'completed'
    await expect(abandonVstSession('learner-1', 'sess-1')).rejects.toThrow(
      VstAnswerConflictError
    )
    await expect(abandonVstSession('learner-1', 'sess-x')).rejects.toThrow(
      VstSessionNotFoundError
    )
  })
})