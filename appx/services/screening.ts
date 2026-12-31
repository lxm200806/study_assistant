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

type PendingScreenAnswer = ScreeningAnswerBody & { idempotencyKey?: string }

const pendingScreenAnswers: PendingScreenAnswer[] = []
let screenAnswerFlush: Promise<void> | null = null
let screenAnswerSequence = 0

function nextScreenAnswerBatchKey(): string {
  screenAnswerSequence += 1
  return `screening-${Date.now().toString(36)}-${screenAnswerSequence.toString(36)}`
}

async function drainScreenAnswers(): Promise<void> {
  while (pendingScreenAnswers.length > 0) {
    const batch = pendingScreenAnswers.splice(0, 5)
    const idempotencyKey = batch.find(item => item.idempotencyKey)?.idempotencyKey ?? nextScreenAnswerBatchKey()
    for (const item of batch) item.idempotencyKey = idempotencyKey
    try {
      const items = batch.map(({ idempotencyKey: _, ...item }) => item)
      await request<{ results: ScreeningAnswerData[] }>('/screening/answer/batch', 'POST', { items }, {
        'Idempotency-Key': idempotencyKey
      })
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
    return request<{ results: ScreeningAnswerData[] }>('/screening/answer/batch', 'POST', { items }, {
      'Idempotency-Key': nextScreenAnswerBatchKey()
    })
  },

  flushAnswers: flushScreenAnswers
}
