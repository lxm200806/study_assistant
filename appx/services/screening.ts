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

const pendingScreenAnswers: ScreeningAnswerBody[] = []
let screenAnswerFlush: Promise<void> | null = null

async function drainScreenAnswers(): Promise<void> {
  while (pendingScreenAnswers.length > 0) {
    const batch = pendingScreenAnswers.splice(0, 5)
    try {
      await request<{ results: ScreeningAnswerData[] }>('/screening/answer/batch', 'POST', { items: batch })
    } catch (error) {
      pendingScreenAnswers.unshift(...batch)
      throw error
    }
  }
}

function flushScreenAnswers(): Promise<void> {
  if (screenAnswerFlush == null) screenAnswerFlush = drainScreenAnswers().finally(() => { screenAnswerFlush = null })
  return screenAnswerFlush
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
    pendingScreenAnswers.push(body)
    if (pendingScreenAnswers.length >= 5) void flushScreenAnswers().catch(() => {})
    return Promise.resolve({ success: true, data: {} as ScreeningAnswerData })
  },

  answerBatch(
    items: ScreeningAnswerBody[]
  ): Promise<ApiResponse<{ results: ScreeningAnswerData[] }>> {
    return request<{ results: ScreeningAnswerData[] }>('/screening/answer/batch', 'POST', { items })
  },

  flushAnswers: flushScreenAnswers
}
