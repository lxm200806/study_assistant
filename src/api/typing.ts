import { request } from './client'
import { buildQuery } from '@/utils/query'
import type {
  TypingAnswerBody,
  TypingAnswerData,
  TypingQueueData,
  TypingQueueQuery,
  TypingSummaryData
} from '@/types/api-contract'

export const typingAPI = {
  summary: (bookCode: string, mode = 'follow') =>
    request<TypingSummaryData>(
      `/typing/summary?bookCode=${encodeURIComponent(bookCode)}&mode=${encodeURIComponent(mode)}`,
      'GET'
    ),
  queue: (options: {
    bookCode?: string
    source: TypingQueueQuery['source']
    count: number
    mode?: TypingQueueQuery['mode']
    includeMastered?: boolean
    allBooks?: boolean
  }) => {
    const query = buildQuery({
      source: options.source,
      count: options.count,
      bookCode: options.bookCode,
      mode: options.mode,
      includeMastered: options.includeMastered ? 1 : undefined,
      allBooks: options.allBooks ? 1 : undefined
    })
    return request<TypingQueueData>(`/typing/queue?${query}`, 'GET')
  },
  answer: (wordId: string, isCorrect: boolean, mode: TypingAnswerBody['mode'] = 'follow') => {
    const body: TypingAnswerBody = { wordId, isCorrect, mode }
    return request<TypingAnswerData>('/typing/answer', 'POST', body)
  },
  mark: (wordId: string, patch: { favorite?: boolean; skipMastered?: boolean }) =>
    request('/typing/marks', 'PUT', { wordId, ...patch }),
  activity: (count: number) => request('/typing/activity', 'POST', { count }),
  articles: () => request('/typing/articles', 'GET'),
  article: (id: string) => request(`/typing/articles/${encodeURIComponent(id)}`, 'GET'),
  articleAnswer: (articleKey: string, sentenceIndex: number, isCorrect: boolean, linear = false) =>
    request('/typing/articles/answer', 'POST', { articleKey, sentenceIndex, isCorrect, linear }),
  history: (end: string) => request(`/typing/history?end=${encodeURIComponent(end)}&days=112`, 'GET'),
  session: (body: {
    date: string
    durationMs: number
    typedChars: number
    correctChars: number
    itemCount: number
    correctCount: number
    kind: 'words' | 'article'
  }) => request('/typing/sessions', 'POST', body),
  flushReviews: () => request('/typing/reviews/flush', 'POST')
}
