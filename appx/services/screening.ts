import { request } from '@/services/client'
import { buildQuery } from '@/utils/query'
import type { ApiResponse } from '@/types/auth'
import type { Vocabulary } from '@/types/learning'

export type ScreeningSkill = 'reading' | 'typing'

export interface ScreeningQueueData {
  words: Vocabulary[]
  total?: number
}

export interface ScreeningAnswerData {
  grade?: string
  skipMastered?: boolean
  inWrongBook?: boolean
  due?: string | null
  zhidou?: { balance: number; canPlay: boolean; member: boolean } | null
}

export interface ScreeningAnswerBody {
  bookCode: string
  wordId: string
  skill: ScreeningSkill
  firstTryCorrect: boolean
  eventuallyCorrect: boolean
}

export const screeningAPI = {
  queue(
    bookCode: string,
    skill: ScreeningSkill,
    count: number
  ): Promise<ApiResponse<ScreeningQueueData>> {
    const safeCount = Math.min(100, Math.max(1, Math.floor(count)))
    return request<ScreeningQueueData>(
      `/screening/queue?${buildQuery({ bookCode, skill, count: safeCount })}`,
      'GET'
    )
  },

  answer(body: ScreeningAnswerBody): Promise<ApiResponse<ScreeningAnswerData>> {
    return request<ScreeningAnswerData>('/screening/answer', 'POST', body)
  }
}
