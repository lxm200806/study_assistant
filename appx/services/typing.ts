import { request } from '@/services/client'
import { buildQuery } from '@/utils/query'
import type { ApiResponse } from '@/types/auth'

export interface TypingSummary {
  bookCode: string
  mode: string
  bookWords: number
  due: number
  unseen: number
  skipped: number
  wrong: number
  favorite: number
}

export interface TypingQueueWord {
  id: string
  word: string
  meaning: string
  phonetic?: string
  phoneticUk?: string
  phoneticUs?: string
  englishMeaning?: string
  example?: string
  senseKey?: string
  senseLabel?: string
  display?: string
  wordClass?: string
  syllables?: {
    spelling?: string
    uk?: string
    us?: string
  }
  favorite?: boolean
  skipMastered?: boolean
  inWrongBook?: boolean
  writeScore?: number
  practiced?: boolean
}

export interface TypingQueueData {
  source: string
  mode: string
  scopedToBook: boolean
  bookCode?: string
  words: TypingQueueWord[]
  newLimitReached?: boolean
}

export interface TypingAnswerData {
  mastery?: number
  practiceCount?: number
  correctCount?: number
  zhidou?: { balance: number; canPlay: boolean; member: boolean }
}

type PendingTypingAnswer = { wordId: string; isCorrect: boolean; mode: string; idempotencyKey?: string }

const pendingWordAnswers: PendingTypingAnswer[] = []
let answerBatchFlush: Promise<void> | null = null
let answerBatchSequence = 0

function nextAnswerBatchKey(prefix: string): string {
  answerBatchSequence += 1
  return `${prefix}-${Date.now().toString(36)}-${answerBatchSequence.toString(36)}`
}

async function drainAnswerBatch(): Promise<void> {
  while (pendingWordAnswers.length > 0) {
    const batch = pendingWordAnswers.splice(0, 5)
    const idempotencyKey = batch.find(item => item.idempotencyKey)?.idempotencyKey ?? nextAnswerBatchKey('typing')
    for (const item of batch) item.idempotencyKey = idempotencyKey
    try {
      const items = batch.map(({ idempotencyKey: _, ...item }) => item)
      await request<{ results: TypingAnswerData[] }>('/typing/answer/batch', 'POST', { items }, {
        'Idempotency-Key': idempotencyKey
      })
    } catch (error) {
      pendingWordAnswers.unshift(...batch)
      throw error
    }
  }
}

function flushAnswerBatch(): Promise<void> {
  if (answerBatchFlush == null) answerBatchFlush = drainAnswerBatch().finally(() => { answerBatchFlush = null })
  return answerBatchFlush
}

export interface TypingArticleSentence {
  index: number
  text: string
  translation: string
  articleKey: string
  title: string
  practiceCount?: number
  due?: string | null
  fsrsState?: string
}

export interface TypingArticleData {
  id: string
  title: string
  source: string
  builtin: boolean
  body: string
  translation: string
  sentences: TypingArticleSentence[]
}

export interface TypingHistoryDay {
  date: string
  items: number
  minutes: number
  charsPerMinute: number
  level: number
}

export interface TypingHistoryData {
  days: TypingHistoryDay[]
  speed: Array<{ at: string; charsPerMinute: number }>
}

export interface TypingSessionBody {
  date: string
  durationMs: number
  typedChars: number
  correctChars: number
  itemCount: number
  correctCount: number
  kind: 'words' | 'article'
}

export const typingAPI = {
  summary(bookCode: string, mode = 'follow'): Promise<ApiResponse<TypingSummary>> {
    return request<TypingSummary>(
      `/typing/summary?${buildQuery({ bookCode, mode })}`,
      'GET'
    )
  },

  queue(options: {
    source: 'smart' | 'wrong' | 'favorite' | 'random' | 'list'
    wordIds?: string[]
    count: number
    bookCode?: string
    mode?: string
    extraNew?: boolean
  }): Promise<ApiResponse<TypingQueueData>> {
    return request<TypingQueueData>(
      `/typing/queue?${buildQuery({
        source: options.source,
        wordIds: options.wordIds?.join(','),
        count: options.count,
        bookCode: options.bookCode,
        mode: options.mode,
        extraNew: options.extraNew ? '1' : undefined
      })}`,
      'GET'
    )
  },

  mark(wordId: string, flags: { favorite?: boolean; skipMastered?: boolean }): Promise<ApiResponse<unknown>> {
    return request<unknown>('/typing/marks', 'PUT', { wordId, ...flags })
  },

  answer(
    wordId: string,
    isCorrect: boolean,
    mode = 'follow'
  ): Promise<ApiResponse<TypingAnswerData>> {
    pendingWordAnswers.push({ wordId, isCorrect, mode })
    if (pendingWordAnswers.length >= 5) void flushAnswerBatch().catch(() => {})
    return Promise.resolve({ success: true, data: {} as TypingAnswerData })
  },

  answerBatch(
    items: Array<{ wordId: string; isCorrect: boolean; mode: string }>
  ): Promise<ApiResponse<{ results: TypingAnswerData[] }>> {
    return request<{ results: TypingAnswerData[] }>('/typing/answer/batch', 'POST', { items }, {
      'Idempotency-Key': nextAnswerBatchKey('typing-direct')
    })
  },

  flushAnswerBatch,

  article(id: string): Promise<ApiResponse<TypingArticleData>> {
    return request<TypingArticleData>(`/typing/articles/${encodeURIComponent(id)}`, 'GET')
  },

  articleAnswer(
    articleKey: string,
    sentenceIndex: number,
    isCorrect: boolean,
    linear = false
  ): Promise<ApiResponse<unknown>> {
    return request<unknown>('/typing/articles/answer', 'POST', {
      articleKey,
      sentenceIndex,
      isCorrect,
      linear
    })
  },

  session(body: TypingSessionBody): Promise<ApiResponse<unknown>> {
    return request<unknown>('/typing/sessions', 'POST', body)
  },

  flushReviews(): Promise<ApiResponse<unknown>> {
    return request<unknown>('/typing/reviews/flush', 'POST')
  },

  history(end: string): Promise<ApiResponse<TypingHistoryData>> {
    return request<TypingHistoryData>(
      `/typing/history?${buildQuery({ end, days: 112 })}`,
      'GET'
    )
  }
}
