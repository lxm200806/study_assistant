import { request } from '@/services/client'
import type { ApiResponse } from '@/types/auth'

/**
 * VST 词汇量测试 API 封装（方案 §4.3 / §五 step 4）。
 * 后端：POST /api/vst/sessions、GET /api/vst/sessions/:id、POST /api/vst/sessions/:id/answers。
 * 类型与 server responses.ts 的 vst*Schema 对齐；本地接口风格同 screening.ts。
 */

export type VstMode = 'listening' | 'reading'
export type VstFlow = 'classic' | 'cat'

/** 题目视图（无 correctOption；audio 为音频包相对路径，null → 客户端 TTS）。 */
export interface VstQuestionView {
  index: number
  band: number
  word: string
  wordId: string
  meaningZh: string
  options: string[]
  audio: string | null
}

export interface VstBandStat {
  band: number
  size: number
  asked: number
  correct: number
  acc: number
  contribution: number
}

export interface VstRadar {
  score: number
  bands: VstBandStat[]
}

/** 作答记录（报告页错题列表用）。 */
export interface VstAnswerRecord {
  index: number
  word: string
  wordId: string
  band: number
  optionIndex: number
  correctOption: number
  isCorrect: boolean
}

export interface VstSessionView {
  id: string
  learnerId: string
  mode: VstMode
  flow: VstFlow
  status: 'active' | 'completed'
  total: number
  currentBand: number
  wrongStreak: number
  answeredCount: number
  questions: VstQuestionView[]
  answers: VstAnswerRecord[]
  score: number
  radar: VstRadar
  /** active → 下一待答题下标；completed → null */
  currentQuestionIndex: number | null
  finishedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface VstAnswerResult {
  index: number
  word: string
  band: number
  isCorrect: boolean
  optionIndex: number
  correctOption: number
  correctMeaning: string
  answeredCount: number
  total: number
  currentBand: number
  wrongStreak: number
  finished: boolean
  /** CAT 未结束时抽出的下一题；classic 恒 null（题已预抽） */
  nextQuestion: VstQuestionView | null
  score: number | null
  radar: VstRadar | null
}

export interface VstStartBody {
  mode: VstMode
  flow: VstFlow
}

export interface VstAnswerBody {
  index: number
  optionIndex: number
}

export const vstAPI = {
  start(body: VstStartBody): Promise<ApiResponse<VstSessionView>> {
    return request<VstSessionView>('/vst/sessions', 'POST', body)
  },

  get(sessionId: string): Promise<ApiResponse<VstSessionView>> {
    return request<VstSessionView>(`/vst/sessions/${encodeURIComponent(sessionId)}`, 'GET')
  },

  answer(sessionId: string, body: VstAnswerBody): Promise<ApiResponse<VstAnswerResult>> {
    return request<VstAnswerResult>(
      `/vst/sessions/${encodeURIComponent(sessionId)}/answers`,
      'POST',
      body
    )
  }
}