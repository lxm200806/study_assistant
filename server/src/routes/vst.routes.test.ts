import express from 'express'
import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * VST 路由装配测试：mock 服务层 / auth / kv，验证
 * 校验 → 控制器 → 路由（错误映射 404/409、题目视图剥 correctOption、sessionView 形态）。
 */

const svc = vi.hoisted(() => {
  class VstSessionNotFoundError extends Error {
    constructor() {
      super('测试会话不存在')
      this.name = 'VstSessionNotFoundError'
    }
  }
  class VstAnswerConflictError extends Error {
    constructor(message = '答题进度不一致，请刷新重试') {
      super(message)
      this.name = 'VstAnswerConflictError'
    }
  }
  class VstDrawError extends Error {
    constructor(message: string) {
      super(message)
      this.name = 'VstDrawError'
    }
  }
  return {
    startVstSession: vi.fn(),
    getVstSession: vi.fn(),
    getActiveVstSession: vi.fn(),
    listVstSessions: vi.fn(),
    abandonVstSession: vi.fn(),
    recordVstAnswer: vi.fn(),
    noteStudying: vi.fn(),
    VstSessionNotFoundError,
    VstAnswerConflictError,
    VstDrawError
  }
})

vi.mock('../services/vst.service', () => ({
  startVstSession: svc.startVstSession,
  getVstSession: svc.getVstSession,
  getActiveVstSession: svc.getActiveVstSession,
  listVstSessions: svc.listVstSessions,
  abandonVstSession: svc.abandonVstSession,
  recordVstAnswer: svc.recordVstAnswer,
  VstSessionNotFoundError: svc.VstSessionNotFoundError,
  VstAnswerConflictError: svc.VstAnswerConflictError,
  VstDrawError: svc.VstDrawError
}))

vi.mock('../services/kv.service', () => ({
  noteStudying: svc.noteStudying,
  kvGet: vi.fn().mockResolvedValue(null),
  kvSet: vi.fn().mockResolvedValue(undefined),
  resetKvMemory: vi.fn()
}))

const auth = vi.hoisted(() => ({
  learnerId: 'learner-1' as string | null,
  studyUserId: vi.fn()
}))

const entitlement = vi.hoisted(() => ({ hasPermission: vi.fn() }))

vi.mock('../entitlements/entitlement.service', () => ({
  hasPermission: entitlement.hasPermission
}))

vi.mock('../middleware/auth', () => ({
  authMiddleware: (req: { userId?: string; learnerId?: string }, _res: unknown, next: () => void) => {
    req.userId = 'account-1'
    req.learnerId = auth.learnerId ?? undefined
    next()
  },
  studyUserId: () => {
    if (!auth.learnerId) throw new Error('请先添加学生')
    return auth.learnerId
  }
}))

import vstRoutes from './vst.routes'

function buildApp() {
  const app = express()
  app.use(express.json())
  app.use('/api/vst', vstRoutes)
  return app
}

function makeQuestion(over: Record<string, unknown> = {}) {
  return {
    index: 0,
    band: 3,
    word: 'abandon',
    wordId: 'id-abandon',
    meaningZh: '放弃；抛弃',
    options: ['放弃；抛弃', ' abroad；在国外', '能力', '碎片'],
    correctOption: 0,
    audio: null,
    ...over
  }
}

function makeSession(over: Record<string, unknown> = {}) {
  return {
    id: 'sess-1',
    learnerId: 'learner-1',
    mode: 'reading',
    flow: 'normal',
    status: 'active',
    total: 40,
    currentBand: 0,
    answeredCount: 0,
    questions: [makeQuestion()],
    answers: [],
    score: 0,
    radar: { score: 0, bands: [] },
    finishedAt: null,
    createdAt: new Date('2026-12-23T00:00:00Z'),
    updatedAt: new Date('2026-12-23T00:00:00Z'),
    ...over
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  auth.learnerId = 'learner-1'
})

describe('POST /api/vst/sessions', () => {
  it('深度测试要会员：非会员 403，普通测试不校验', async () => {
    entitlement.hasPermission.mockResolvedValue(false)

    const denied = await request(buildApp()).post('/api/vst/sessions').send({ mode: 'reading', flow: 'deep' })
    expect(denied.status).toBe(403)
    expect(denied.body.code).toBe('PERMISSION_DENIED')
    expect(entitlement.hasPermission).toHaveBeenCalledWith('account-1', 'english.books.all')
    expect(svc.startVstSession).not.toHaveBeenCalled()

    entitlement.hasPermission.mockClear()
    svc.startVstSession.mockResolvedValue(makeSession())
    const normal = await request(buildApp()).post('/api/vst/sessions').send({ mode: 'reading', flow: 'normal' })
    expect(normal.status).toBe(200)
    expect(entitlement.hasPermission).not.toHaveBeenCalled()
  })

  it('会员可以开深度测试，可带上要接着做的普通测试', async () => {
    entitlement.hasPermission.mockResolvedValue(true)
    svc.startVstSession.mockResolvedValue(makeSession({ flow: 'deep' }))

    const res = await request(buildApp())
      .post('/api/vst/sessions')
      .send({ mode: 'reading', flow: 'deep', fromSessionId: 'sess-0' })

    expect(res.status).toBe(200)
    expect(svc.startVstSession).toHaveBeenCalledWith('learner-1', {
      mode: 'reading',
      flow: 'deep',
      fromSessionId: 'sess-0'
    })
  })
  it('开会话成功：题目视图剥 correctOption 与 meaningZh，附 currentQuestionIndex 与 ISO 日期', async () => {
    svc.startVstSession.mockResolvedValue(makeSession())

    const res = await request(buildApp())
      .post('/api/vst/sessions')
      .send({ mode: 'reading', flow: 'normal' })

    expect(res.status).toBe(200)
    expect(res.body.success).toBe(true)
    expect(res.body.data.id).toBe('sess-1')
    expect(res.body.data.total).toBe(40)
    expect(res.body.data.currentQuestionIndex).toBe(0)
    expect(res.body.data.questions).toHaveLength(1)
    expect(res.body.data.questions[0]).not.toHaveProperty('correctOption')
    expect(res.body.data.questions[0]).not.toHaveProperty('meaningZh')
    expect(res.body.data.questions[0].word).toBe('abandon')
    expect(res.body.data.createdAt).toBe('2026-12-23T00:00:00.000Z')
    expect(svc.startVstSession).toHaveBeenCalledWith('learner-1', {
      mode: 'reading',
      flow: 'normal'
    })
    expect(svc.noteStudying).toHaveBeenCalledWith('learner-1', 'english')
  })

  it('body 非法（mode 不在枚举）→ 400 INVALID_REQUEST', async () => {
    const res = await request(buildApp())
      .post('/api/vst/sessions')
      .send({ mode: 'speaking', flow: 'normal' })

    expect(res.status).toBe(400)
    expect(res.body.code).toBe('INVALID_REQUEST')
    expect(svc.startVstSession).not.toHaveBeenCalled()
  })

  it('无当前学生 → 409', async () => {
    auth.learnerId = null

    const res = await request(buildApp())
      .post('/api/vst/sessions')
      .send({ mode: 'reading', flow: 'normal' })

    expect(res.status).toBe(409)
    expect(res.body.error).toBe('请先添加学生')
    expect(svc.startVstSession).not.toHaveBeenCalled()
  })
})

describe('GET /api/vst/sessions/:id', () => {
  it('查回会话', async () => {
    svc.getVstSession.mockResolvedValue(
      makeSession({
        answeredCount: 3,
        flow: 'deep',
        questions: [0, 1, 2, 3].map(i => makeQuestion({ index: i }))
      })
    )

    const res = await request(buildApp()).get('/api/vst/sessions/sess-1')

    expect(res.status).toBe(200)
    expect(res.body.data.answeredCount).toBe(3)
    expect(res.body.data.currentQuestionIndex).toBe(3)
    expect(svc.getVstSession).toHaveBeenCalledWith('learner-1', 'sess-1')
  })

  it('completed 会话 currentQuestionIndex 为 null，报告视图带 meaningZh', async () => {
    svc.getVstSession.mockResolvedValue(
      makeSession({
        status: 'completed',
        answeredCount: 1,
        questions: [makeQuestion(), makeQuestion({ index: 1 })],
        finishedAt: new Date('2026-12-23T00:05:00Z')
      })
    )

    const res = await request(buildApp()).get('/api/vst/sessions/sess-1')

    expect(res.status).toBe(200)
    expect(res.body.data.currentQuestionIndex).toBeNull()
    expect(res.body.data.finishedAt).toBe('2026-12-23T00:05:00.000Z')
    expect(res.body.data.questions[0].meaningZh).toBe('放弃；抛弃')
    expect(res.body.data.questions[0]).not.toHaveProperty('correctOption')
  })

  it('active 会话只对已答题揭示 meaningZh，待答题不泄露', async () => {
    svc.getVstSession.mockResolvedValue(
      makeSession({
        answeredCount: 1,
        questions: [makeQuestion(), makeQuestion({ index: 1 })]
      })
    )

    const res = await request(buildApp()).get('/api/vst/sessions/sess-1')

    expect(res.status).toBe(200)
    expect(res.body.data.questions[0].meaningZh).toBe('放弃；抛弃')
    expect(res.body.data.questions[1]).not.toHaveProperty('meaningZh')
  })

  it('会话不存在 → 404', async () => {
    svc.getVstSession.mockRejectedValue(new svc.VstSessionNotFoundError())

    const res = await request(buildApp()).get('/api/vst/sessions/sess-1')

    expect(res.status).toBe(404)
    expect(res.body.error).toBe('测试会话不存在')
  })
})

describe('POST /api/vst/sessions/:id/answers', () => {
  it('答对未结束：揭示 correctOption，nextQuestion 为视图', async () => {
    svc.recordVstAnswer.mockResolvedValue({
      index: 0,
      word: 'abandon',
      band: 3,
      isCorrect: true,
      optionIndex: 0,
      correctOption: 0,
      correctMeaning: '放弃；抛弃',
      answeredCount: 1,
      total: 30,
      currentBand: 4,
      finished: false,
      nextQuestion: makeQuestion({ index: 1, band: 4, word: 'abroad' }),
      score: null,
      radar: null
    })

    const res = await request(buildApp())
      .post('/api/vst/sessions/sess-1/answers')
      .send({ index: 0, optionIndex: 0 })

    expect(res.status).toBe(200)
    expect(res.body.data.correctOption).toBe(0)
    expect(res.body.data.correctMeaning).toBe('放弃；抛弃')
    expect(res.body.data.nextQuestion.band).toBe(4)
    expect(res.body.data.nextQuestion).not.toHaveProperty('correctOption')
    expect(svc.recordVstAnswer).toHaveBeenCalledWith('learner-1', 'sess-1', {
      index: 0,
      optionIndex: 0
    })
  })

  it('答完 finished：带 score/radar', async () => {
    const radar = { score: 350, bands: [] }
    svc.recordVstAnswer.mockResolvedValue({
      index: 4,
      word: 'ability',
      band: 3,
      isCorrect: false,
      optionIndex: 2,
      correctOption: 0,
      correctMeaning: '放弃；抛弃',
      answeredCount: 5,
      total: 30,
      currentBand: 2,
      finished: true,
      nextQuestion: null,
      score: 350,
      radar
    })

    const res = await request(buildApp())
      .post('/api/vst/sessions/sess-1/answers')
      .send({ index: 4, optionIndex: 2 })

    expect(res.status).toBe(200)
    expect(res.body.data.finished).toBe(true)
    expect(res.body.data.score).toBe(350)
    expect(res.body.data.radar).toEqual(radar)
    expect(res.body.data.nextQuestion).toBeNull()
  })

  it('会话已结束 → 409', async () => {
    svc.recordVstAnswer.mockRejectedValue(new svc.VstAnswerConflictError('会话已结束'))

    const res = await request(buildApp())
      .post('/api/vst/sessions/sess-1/answers')
      .send({ index: 0, optionIndex: 0 })

    expect(res.status).toBe(409)
    expect(res.body.error).toBe('会话已结束')
  })

  it('会话不存在 → 404', async () => {
    svc.recordVstAnswer.mockRejectedValue(new svc.VstSessionNotFoundError())

    const res = await request(buildApp())
      .post('/api/vst/sessions/sess-1/answers')
      .send({ index: 0, optionIndex: 0 })

    expect(res.status).toBe(404)
  })

  it('optionIndex 越界 → 400（schema 层挡住）', async () => {
    const res = await request(buildApp())
      .post('/api/vst/sessions/sess-1/answers')
      .send({ index: 0, optionIndex: 9 })

    expect(res.status).toBe(400)
    expect(res.body.code).toBe('INVALID_REQUEST')
    expect(svc.recordVstAnswer).not.toHaveBeenCalled()
  })

  it('index 为负 → 400', async () => {
    const res = await request(buildApp())
      .post('/api/vst/sessions/sess-1/answers')
      .send({ index: -1, optionIndex: 0 })

    expect(res.status).toBe(400)
    expect(svc.recordVstAnswer).not.toHaveBeenCalled()
  })
})

describe('GET /api/vst/sessions/active', () => {
  it('返回进行中会话，待答题不带 meaningZh', async () => {
    svc.getActiveVstSession.mockResolvedValue(
      makeSession({
        answeredCount: 2,
        questions: [0, 1, 2, 3].map(i => makeQuestion({ index: i }))
      })
    )

    const res = await request(buildApp()).get('/api/vst/sessions/active')

    expect(res.status).toBe(200)
    expect(res.body.data.id).toBe('sess-1')
    expect(res.body.data.currentQuestionIndex).toBe(2)
    expect(res.body.data.questions[2]).not.toHaveProperty('meaningZh')
    expect(svc.getActiveVstSession).toHaveBeenCalledWith('learner-1')
  })

  it('没有进行中会话 → data: null', async () => {
    svc.getActiveVstSession.mockResolvedValue(null)

    const res = await request(buildApp()).get('/api/vst/sessions/active')

    expect(res.status).toBe(200)
    expect(res.body.success).toBe(true)
    expect(res.body.data).toBeNull()
  })
})

describe('GET /api/vst/sessions', () => {
  it('返回历史摘要列表并透传 status/limit', async () => {
    svc.listVstSessions.mockResolvedValue({
      total: 3,
      items: [
        {
          id: 'sess-2',
          mode: 'reading',
          flow: 'normal',
          status: 'completed',
          total: 40,
          answeredCount: 40,
          correctCount: 30,
          score: 3200,
          createdAt: new Date('2026-12-24T00:00:00Z'),
          finishedAt: new Date('2026-12-24T00:05:00Z')
        }
      ]
    })

    const res = await request(buildApp()).get('/api/vst/sessions?status=completed&limit=5')

    expect(res.status).toBe(200)
    expect(svc.listVstSessions).toHaveBeenCalledWith('learner-1', {
      status: 'completed',
      limit: 5
    })
    expect(res.body.data.total).toBe(3)
    expect(res.body.data.items[0]).toMatchObject({
      id: 'sess-2',
      correctCount: 30,
      createdAt: '2026-12-24T00:00:00.000Z',
      finishedAt: '2026-12-24T00:05:00.000Z'
    })
  })

  it('status/limit 非法 → 400', async () => {
    const res = await request(buildApp()).get('/api/vst/sessions?limit=100')

    expect(res.status).toBe(400)
    expect(res.body.code).toBe('INVALID_REQUEST')
    expect(svc.listVstSessions).not.toHaveBeenCalled()
  })
})

describe('POST /api/vst/sessions/:id/abandon', () => {
  it('放弃成功返回会话视图', async () => {
    svc.abandonVstSession.mockResolvedValue(makeSession({ status: 'abandoned' }))

    const res = await request(buildApp()).post('/api/vst/sessions/sess-1/abandon')

    expect(res.status).toBe(200)
    expect(res.body.data.status).toBe('abandoned')
    expect(svc.abandonVstSession).toHaveBeenCalledWith('learner-1', 'sess-1')
  })

  it('已完成会话 → 409；不存在 → 404', async () => {
    svc.abandonVstSession.mockRejectedValueOnce(new svc.VstAnswerConflictError('会话已结束'))
    let res = await request(buildApp()).post('/api/vst/sessions/sess-1/abandon')
    expect(res.status).toBe(409)

    svc.abandonVstSession.mockRejectedValueOnce(new svc.VstSessionNotFoundError())
    res = await request(buildApp()).post('/api/vst/sessions/sess-1/abandon')
    expect(res.status).toBe(404)
  })
})