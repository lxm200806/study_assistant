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
import { VST_DEEP_QUESTIONS } from './vst-deep'
import { VST_MAX_QUESTIONS } from './vst-logic'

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

type StoredQuestion = { word: string; wordId: string; correctOption: number; band: number }

const currentQuestion = () => store!.questions[store!.answeredCount] as unknown as StoredQuestion

/** 按给定作答方式答当前题。 */
function answerCurrent(choose: (q: StoredQuestion) => number) {
  return recordVstAnswer(
    'learner-1',
    'sess-1',
    { index: store!.answeredCount, optionIndex: choose(currentQuestion()) },
    rnd
  )
}

const right = (q: StoredQuestion) => q.correctOption

describe('startVstSession', () => {
  it.each(['normal', 'deep'] as const)('%s：只抽第一题，从最容易的一层开始', async flow => {
    const session = await startVstSession('learner-1', { mode: 'reading', flow }, rnd)

    expect(session.status).toBe('active')
    expect(session.total).toBe(flow === 'normal' ? VST_MAX_QUESTIONS : VST_MAX_QUESTIONS + VST_DEEP_QUESTIONS)
    expect(session.currentBand).toBe(1)
    expect(session.questions).toHaveLength(1)
    expect(session.radar.score).toBe(0)
    const q = session.questions[0]
    expect(q.band).toBe(1)
    expect(q.theme).toBeUndefined()
    expect(new Set(q.options).size).toBe(4)
    expect(q.options[q.correctOption]).toBe(q.meaningZh)
    expect(q.wordId).toBe(`id-${q.word}`)
  })
  it('id 解析失败的候选顺延下一个', async () => {
    prismaMock.vocabulary.findMany.mockResolvedValueOnce([])

    const session = await startVstSession('learner-1', { mode: 'reading', flow: 'deep' }, rnd)

    expect(session.questions[0].wordId).toMatch(/^id-/)
    expect(prismaMock.vocabulary.findMany.mock.calls.length).toBeGreaterThan(1)
  })
})

describe('getVstSession', () => {
  it('查回会话并解析 Json 字段', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'normal' }, rnd)

    const session = await getVstSession('learner-1', 'sess-1')
    expect(session.id).toBe('sess-1')
    expect(session.questions).toHaveLength(1)
    expect(session.radar).toMatchObject({ score: 0, bands: expect.any(Array) })
  })

  it('不存在或他人会话 → VstSessionNotFoundError', async () => {
    await expect(getVstSession('learner-1', 'sess-1')).rejects.toThrow(VstSessionNotFoundError)
    await startVstSession('learner-1', { mode: 'reading', flow: 'normal' }, rnd)
    await expect(getVstSession('learner-2', 'sess-1')).rejects.toThrow(VstSessionNotFoundError)
  })
})

describe('recordVstAnswer', () => {
  it('答对：落 TrainingRecord/VocabularyStat，抽下一层的题', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'normal' }, rnd)
    const q0 = currentQuestion()

    const result = await answerCurrent(right)

    expect(result.isCorrect).toBe(true)
    expect(result.word).toBe(q0.word)
    expect(result.finished).toBe(false)
    expect(result.currentBand).toBe(2)
    expect(result.nextQuestion!.band).toBe(2)
    expect(result.score).toBeNull()
    expect(result.radar).toBeNull()
    expect(store!.questions).toHaveLength(2)
    expect(prismaMock.tx.trainingRecord.create).toHaveBeenCalledWith({
      data: { learnerId: 'learner-1', wordId: q0.wordId, type: 'vst', isCorrect: true }
    })
    expect(prismaMock.tx.vocabularyStat.upsert).toHaveBeenCalledWith({
      where: { learnerId_wordId_type: { learnerId: 'learner-1', wordId: q0.wordId, type: 'vst' } },
      create: expect.objectContaining({ practiceCount: 1, correctCount: 1 }),
      update: expect.objectContaining({ lastPractice: expect.any(Date) })
    })
  })

  it('选「不认识」记为不对，测试继续', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'deep' }, rnd)

    const result = await answerCurrent(() => -1)

    expect(result.isCorrect).toBe(false)
    expect(result.optionIndex).toBe(-1)
    expect(result.finished).toBe(false)
    expect(store!.answers[0]).toMatchObject({ optionIndex: -1, isCorrect: false })
  })

  /** 认识前 6 层（到 4000 名）的词，之后点不认识。 */
  const knowsFirstLevels = (q: StoredQuestion) => (q.band <= 6 ? q.correctOption : -1)

  async function answerUntilDone() {
    let result = await answerCurrent(knowsFirstLevels)
    while (!result.finished) result = await answerCurrent(knowsFirstLevels)
    return result
  }

  it('90 天内测过普通测试的学生热启动：从上次分数所在层开始', async () => {
    // 上一次完成成绩 6000 词（第一次 findFirst 调用即热启动查询）
    prismaMock.vstSession.findFirst.mockImplementationOnce(async () => ({ score: 6000 }))

    await startVstSession('learner-1', { mode: 'reading', flow: 'normal' }, rnd)

    expect(store!.questions[0].band).toBeGreaterThan(1)
  })

  it('normal 估得够准就结束，不出深度报告', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'normal' }, rnd)

    const result = await answerUntilDone()

    expect(result.answeredCount).toBeGreaterThanOrEqual(30)
    expect(result.answeredCount).toBeLessThanOrEqual(VST_MAX_QUESTIONS)
    expect(result.nextQuestion).toBeNull()
    expect(store!.status).toBe('completed')
    expect(store!.finishedAt).toBeInstanceOf(Date)
    expect(new Set(store!.questions.map(q => q.word)).size).toBe(store!.questions.length)
    expect(result.radar!.score).toBeGreaterThan(3400)
    expect(result.radar!.score).toBeLessThan(4600)
    expect(result.radar!.deep).toBeUndefined()
  }, 60_000)

  it('deep 先估词汇量，再每个主题问 8–20 题（区间紧的提前收尾），出分类报告', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'deep' }, rnd)

    const result = await answerUntilDone()

    const themes = store!.questions.map(q => q.theme).filter(Boolean)
    expect(themes.length).toBeLessThan(VST_DEEP_QUESTIONS)
    for (const id of new Set(themes)) {
      const count = themes.filter(t => t === id).length
      expect(count).toBeGreaterThanOrEqual(8)
      expect(count).toBeLessThanOrEqual(20)
    }
    expect(new Set(store!.questions.map(q => q.word)).size).toBe(store!.questions.length)
    expect(result.total).toBe(result.answeredCount)
    const deep = result.radar!.deep!
    expect(deep.themes.map(t => t.label)).toEqual(['生活', '学习', '科普', '社会', '文体', '情感思维'])
    expect(deep.lists.map(l => l.label)).toEqual(['中考', 'KET', '高考', 'PET', '四级', '六级'])
    expect(deep.stages.map(s => s.label)).toEqual(['小学课本', '初中课本新增', '高中课本新增'])
    for (const group of [...deep.stages, ...deep.lists, ...deep.themes]) {
      expect(group.known).toBeGreaterThanOrEqual(0)
      expect(group.known).toBeLessThanOrEqual(group.size)
      expect(group.low).toBeLessThanOrEqual(group.known)
      expect(group.high).toBeGreaterThanOrEqual(group.known)
    }
    expect(deep.nextBook).not.toBeNull()
  }, 120_000)

  it('普通测试做完可以接着做深度：已答的题带过去，不重做、不重复记录', async () => {
    await startVstSession('learner-1', { mode: 'listening', flow: 'normal' }, rnd)
    const normal = await answerUntilDone()
    const normalQuestions = store!.questions.map(q => q.word)
    prismaMock.tx.trainingRecord.create.mockClear()

    const deep = await startVstSession('learner-1', { mode: 'reading', flow: 'deep', fromSessionId: 'sess-1' }, rnd)

    expect(deep.flow).toBe('deep')
    expect(deep.mode).toBe('listening')
    expect(deep.answeredCount).toBe(normal.answeredCount)
    expect(deep.total).toBe(normal.answeredCount + VST_DEEP_QUESTIONS)
    expect(deep.questions.slice(0, -1).map(q => q.word)).toEqual(normalQuestions)
    expect(deep.questions.at(-1)!.theme).toBeDefined()
    expect(prismaMock.tx.trainingRecord.create).not.toHaveBeenCalled()
  }, 60_000)

  /** 全点「不认识」直到结束。 */
  async function giveUpUntilDone() {
    let result = await answerCurrent(() => -1)
    while (!result.finished) result = await answerCurrent(() => -1)
    return result
  }

  it('全都不认识的普通测试 30 题就结束，也不能接着做深度', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'normal' }, rnd)

    const result = await giveUpUntilDone()

    expect(result.answeredCount).toBe(30)
    expect(result.radar!.score).toBeLessThan(500)
    await expect(
      startVstSession('learner-1', { mode: 'reading', flow: 'deep', fromSessionId: 'sess-1' }, rnd)
    ).rejects.toThrow('暂时不用做主题加测')
  }, 60_000)

  it('直接做深度但词汇量很低：跳过主题加测，报告只给阶段和词表', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'deep' }, rnd)

    const result = await giveUpUntilDone()

    expect(result.answeredCount).toBe(30)
    expect(store!.questions.some(q => q.theme)).toBe(false)
    expect(result.radar!.deep!.themes).toEqual([])
    expect(result.radar!.deep!.stages).toHaveLength(3)
    expect(result.radar!.deep!.nextBook).toEqual({ code: 'zhongkao', label: '中考' })
  }, 60_000)

  it('只能从做完的普通测试继续深度', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'normal' }, rnd)

    await expect(
      startVstSession('learner-1', { mode: 'reading', flow: 'deep', fromSessionId: 'sess-1' }, rnd)
    ).rejects.toThrow('只能从做完的普通测试继续')
    await expect(
      startVstSession('learner-2', { mode: 'reading', flow: 'deep', fromSessionId: 'sess-1' }, rnd)
    ).rejects.toThrow(VstSessionNotFoundError)
  })
  it('会话已结束 → 409', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'normal' }, rnd)
    store!.status = 'completed'

    await expect(
      recordVstAnswer('learner-1', 'sess-1', { index: 0, optionIndex: 0 }, rnd)
    ).rejects.toThrow(VstAnswerConflictError)
    await expect(
      recordVstAnswer('learner-1', 'sess-1', { index: 0, optionIndex: 0 }, rnd)
    ).rejects.toThrow('会话已结束')
  })

  it('index 不等于 answeredCount → 409', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'normal' }, rnd)

    await expect(
      recordVstAnswer('learner-1', 'sess-1', { index: 5, optionIndex: 0 }, rnd)
    ).rejects.toThrow(VstAnswerConflictError)
    expect(prismaMock.$transaction).not.toHaveBeenCalled()
  })

  it('optionIndex 小于 -1 或超过选项数 → 409', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'normal' }, rnd)

    await expect(
      recordVstAnswer('learner-1', 'sess-1', { index: 0, optionIndex: 9 }, rnd)
    ).rejects.toThrow('选项不存在')
    await expect(
      recordVstAnswer('learner-1', 'sess-1', { index: 0, optionIndex: -2 }, rnd)
    ).rejects.toThrow('选项不存在')
  })

  it('乐观锁未认领（answeredCount 已变）→ 409', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'normal' }, rnd)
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
    await startVstSession('learner-1', { mode: 'reading', flow: 'normal' }, rnd)

    const active = await getActiveVstSession('learner-1')
    expect(active?.id).toBe('sess-1')
    expect(active?.status).toBe('active')
    expect(await getActiveVstSession('learner-2')).toBeNull()
  })

  it('开新会话会把旧的 active 会话标记为 abandoned', async () => {
    await startVstSession('learner-1', { mode: 'reading', flow: 'normal' }, rnd)
    await startVstSession('learner-1', { mode: 'listening', flow: 'deep' }, rnd)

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
        flow: 'normal',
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
    await startVstSession('learner-1', { mode: 'reading', flow: 'normal' }, rnd)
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