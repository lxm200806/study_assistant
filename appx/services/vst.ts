import { request } from '@/services/client'
import type { ApiResponse } from '@/types/auth'

/**
 * VST 词汇量测试 API 封装（方案 §4.3 / §五 step 4）。
 * 后端：POST /api/vst/sessions、GET /api/vst/sessions/:id、POST /api/vst/sessions/:id/answers。
 * 类型与 server responses.ts 的 vst*Schema 对齐；本地接口风格同 screening.ts。
 */

export type VstMode = 'listening' | 'reading'
/** normal 普通测试；deep 深度测试（会员）。旧记录里还有 classic / cat。 */
export type VstFlow = 'normal' | 'deep'
export type VstSessionStatus = 'active' | 'completed' | 'abandoned'

/** 题目视图（作答中无 correctOption / meaningZh；audio 为音频包相对路径，null → 客户端 TTS）。 */
export interface VstQuestionView {
  index: number
  band: number
  word: string
  wordId: string
  /** 仅已完成报告会话返回；答题时用作答结果的 correctMeaning。 */
  meaningZh?: string
  options: string[]
  audio: string | null
  /** 主题加测题才有 */
  theme?: string
}

export interface VstBandStat {
  band: number
  size: number
  asked: number
  correct: number
  acc: number
  contribution: number
  from?: number
  to?: number
}

export interface VstGroupStat {
  id: string
  label: string
  size: number
  known: number
  low: number
  high: number
  asked: number
  correct: number
  trend: 'strong' | 'even' | 'weak'
}

export interface VstDeepReport {
  stages: VstGroupStat[]
  lists: VstGroupStat[]
  themes: VstGroupStat[]
  nextBook: { code: string; label: string } | null
}

export interface VstRadar {
  score: number
  low?: number
  high?: number
  bands: VstBandStat[]
  deep?: VstDeepReport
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
  status: VstSessionStatus
  total: number
  currentBand: number
  answeredCount: number
  questions: VstQuestionView[]
  answers: VstAnswerRecord[]
  score: number
  radar: VstRadar
  /** active → 下一待答题下标；completed / abandoned → null */
  currentQuestionIndex: number | null
  finishedAt: string | null
  createdAt: string
  updatedAt: string
}

/** 测试历史摘要（列表页用，不含题目/答案大字段）。 */
export interface VstSessionSummary {
  id: string
  mode: VstMode
  flow: VstFlow
  status: VstSessionStatus
  total: number
  answeredCount: number
  correctCount: number
  score: number
  createdAt: string
  finishedAt: string | null
}

export interface VstSessionList {
  total: number
  items: VstSessionSummary[]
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
  finished: boolean
  /** 未结束时抽出的下一题 */
  nextQuestion: VstQuestionView | null
  score: number | null
  radar: VstRadar | null
}

export interface VstStartBody {
  mode: VstMode
  flow: VstFlow
  /** 从哪次普通测试接着做深度测试 */
  fromSessionId?: string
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

  active(): Promise<ApiResponse<VstSessionView | null>> {
    return request<VstSessionView | null>('/vst/sessions/active', 'GET')
  },

  list(params?: { status?: VstSessionStatus; limit?: number }): Promise<ApiResponse<VstSessionList>> {
    const parts: string[] = []
    if (params?.status != null) parts.push(`status=${encodeURIComponent(params.status)}`)
    if (params?.limit != null) parts.push(`limit=${encodeURIComponent(String(params.limit))}`)
    const query = parts.length > 0 ? `?${parts.join('&')}` : ''
    return request<VstSessionList>(`/vst/sessions${query}`, 'GET')
  },

  abandon(sessionId: string): Promise<ApiResponse<VstSessionView>> {
    return request<VstSessionView>(
      `/vst/sessions/${encodeURIComponent(sessionId)}/abandon`,
      'POST'
    )
  },

  answer(sessionId: string, body: VstAnswerBody): Promise<ApiResponse<VstAnswerResult>> {
    return request<VstAnswerResult>(
      `/vst/sessions/${encodeURIComponent(sessionId)}/answers`,
      'POST',
      body
    )
  }
}