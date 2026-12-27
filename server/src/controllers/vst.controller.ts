import { Request, Response } from 'express'
import {
  VstAnswerConflictError,
  VstSessionNotFoundError,
  abandonVstSession,
  getActiveVstSession,
  getVstSession,
  listVstSessions,
  recordVstAnswer,
  startVstSession,
  type VstSessionRecord
} from '../services/vst.service'
import { toQuestionView, toRevealedQuestionView } from '../services/vst-logic'
import { studyUserId } from '../middleware/auth'
import { internalError } from '../utils/http-errors'
import { noteStudying } from '../services/kv.service'
import { validatedParams, validatedQuery } from '../validation/validate'
import type {
  IdParams,
  StartVstSessionBody,
  VstAnswerBody,
  VstSessionListQuery
} from '../validation/schemas'

/**
 * VST 词汇量测试接口（方案 §4.3）：
 * GET  /vst/sessions/active 查进行中的会话（续测兜底）；
 * GET  /vst/sessions 测试历史摘要；
 * POST /vst/sessions 开会话并抽第一题；
 * GET  /vst/sessions/:id 查会话；
 * POST /vst/sessions/:id/answers 提交一题（顺序作答，就地抽下一题；optionIndex -1＝不认识）；
 * POST /vst/sessions/:id/abandon 放弃进行中的会话。
 * 题目视图作答中剥掉 correctOption/meaningZh，作答响应揭示正确释义；已完成会话的报告才带 meaningZh。
 */

function studyOrReply(req: Request, res: Response) {
  try {
    return studyUserId(req)
  } catch (error) {
    res.status(409).json({ success: false, error: (error as Error).message })
    return null
  }
}

function sessionView(session: VstSessionRecord) {
  const active = session.status === 'active' && session.answeredCount < session.questions.length
  return {
    id: session.id,
    learnerId: session.learnerId,
    mode: session.mode,
    flow: session.flow,
    status: session.status,
    total: session.total,
    currentBand: session.currentBand,
    answeredCount: session.answeredCount,
    questions: session.questions.map(q =>
      session.status === 'completed' || q.index < session.answeredCount
        ? toRevealedQuestionView(q)
        : toQuestionView(q)
    ),
    answers: session.answers,
    score: session.score,
    radar: session.radar,
    currentQuestionIndex: active ? session.answeredCount : null,
    finishedAt: session.finishedAt ? session.finishedAt.toISOString() : null,
    createdAt: session.createdAt.toISOString(),
    updatedAt: session.updatedAt.toISOString()
  }
}

export async function activeVstHandler(req: Request, res: Response) {
  try {
    const userId = studyOrReply(req, res)
    if (!userId) return
    const session = await getActiveVstSession(userId)
    res.status(200).json({ success: true, data: session ? sessionView(session) : null })
  } catch (error) {
    if (error instanceof VstSessionNotFoundError) {
      return res.status(404).json({ success: false, error: error.message })
    }
    internalError(res, error)
  }
}

export async function listVstHandler(req: Request, res: Response) {
  try {
    const userId = studyOrReply(req, res)
    if (!userId) return
    const query = validatedQuery<VstSessionListQuery>(res)
    const result = await listVstSessions(userId, query)
    res.status(200).json({
      success: true,
      data: {
        total: result.total,
        items: result.items.map(item => ({
          ...item,
          createdAt: item.createdAt.toISOString(),
          finishedAt: item.finishedAt ? item.finishedAt.toISOString() : null
        }))
      }
    })
  } catch (error) {
    internalError(res, error)
  }
}

export async function abandonVstHandler(req: Request, res: Response) {
  try {
    const userId = studyOrReply(req, res)
    if (!userId) return
    const { id } = validatedParams<IdParams>(res)
    const session = await abandonVstSession(userId, id)
    res.status(200).json({ success: true, data: sessionView(session) })
  } catch (error) {
    if (error instanceof VstSessionNotFoundError) {
      return res.status(404).json({ success: false, error: error.message })
    }
    if (error instanceof VstAnswerConflictError) {
      return res.status(409).json({ success: false, error: error.message })
    }
    internalError(res, error)
  }
}

export async function startVstHandler(req: Request, res: Response) {
  try {
    const userId = studyOrReply(req, res)
    if (!userId) return
    const { mode, flow, fromSessionId } = req.body as StartVstSessionBody

    const session = await startVstSession(userId, { mode, flow, fromSessionId })
    noteStudying(userId, 'english')
    res.status(200).json({ success: true, data: sessionView(session) })
  } catch (error) {
    if (error instanceof VstSessionNotFoundError) {
      return res.status(404).json({ success: false, error: error.message })
    }
    if (error instanceof VstAnswerConflictError) {
      return res.status(409).json({ success: false, error: error.message })
    }
    internalError(res, error)
  }
}

export async function getVstHandler(req: Request, res: Response) {
  try {
    const userId = studyOrReply(req, res)
    if (!userId) return
    const { id } = validatedParams<IdParams>(res)

    const session = await getVstSession(userId, id)
    res.status(200).json({ success: true, data: sessionView(session) })
  } catch (error) {
    if (error instanceof VstSessionNotFoundError) {
      return res.status(404).json({ success: false, error: error.message })
    }
    internalError(res, error)
  }
}

export async function answerVstHandler(req: Request, res: Response) {
  try {
    const userId = studyOrReply(req, res)
    if (!userId) return
    const { id } = validatedParams<IdParams>(res)
    const { index, optionIndex } = req.body as VstAnswerBody

    const result = await recordVstAnswer(userId, id, { index, optionIndex })
    noteStudying(userId, 'english')
    res.status(200).json({
      success: true,
      data: {
        ...result,
        nextQuestion: result.nextQuestion ? toQuestionView(result.nextQuestion) : null
      }
    })
  } catch (error) {
    if (error instanceof VstSessionNotFoundError) {
      return res.status(404).json({ success: false, error: error.message })
    }
    if (error instanceof VstAnswerConflictError) {
      return res.status(409).json({ success: false, error: error.message })
    }
    internalError(res, error)
  }
}