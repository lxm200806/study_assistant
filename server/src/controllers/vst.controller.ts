import { Request, Response } from 'express'
import {
  VstAnswerConflictError,
  VstSessionNotFoundError,
  getVstSession,
  recordVstAnswer,
  startVstSession,
  type VstSessionRecord
} from '../services/vst.service'
import { toQuestionView } from '../services/vst-logic'
import { studyUserId } from '../middleware/auth'
import { internalError } from '../utils/http-errors'
import { noteStudying } from '../services/kv.service'
import { validatedParams } from '../validation/validate'
import type { IdParams, StartVstSessionBody, VstAnswerBody } from '../validation/schemas'

/**
 * VST 词汇量测试接口（方案 §4.3）：
 * POST /vst/sessions 开会话（classic 预抽 40 题 / cat 抽 band3 首题）；
 * GET  /vst/sessions/:id 查会话；
 * POST /vst/sessions/:id/answers 提交一题（顺序作答，cat 就地抽下一题）。
 * 题目视图统一剥掉 correctOption，作答响应里才揭示。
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
    wrongStreak: session.wrongStreak,
    answeredCount: session.answeredCount,
    questions: session.questions.map(toQuestionView),
    answers: session.answers,
    score: session.score,
    radar: session.radar,
    currentQuestionIndex: active ? session.answeredCount : null,
    finishedAt: session.finishedAt ? session.finishedAt.toISOString() : null,
    createdAt: session.createdAt.toISOString(),
    updatedAt: session.updatedAt.toISOString()
  }
}

export async function startVstHandler(req: Request, res: Response) {
  try {
    const userId = studyOrReply(req, res)
    if (!userId) return
    const { mode, flow } = req.body as StartVstSessionBody

    const session = await startVstSession(userId, { mode, flow })
    noteStudying(userId, 'english')
    res.status(200).json({ success: true, data: sessionView(session) })
  } catch (error) {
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