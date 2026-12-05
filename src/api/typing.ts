import { request } from './client'
import { buildQuery } from '@/utils/query'
import type {
  TypingAnswerBody,
  TypingAnswerData,
  TypingCreateListData,
  TypingListBody,
  TypingListsData,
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
    listId?: string
    mode?: TypingQueueQuery['mode']
    includeMastered?: boolean
    allBooks?: boolean
  }) => {
    const query = buildQuery({
      source: options.source,
      count: options.count,
      bookCode: options.bookCode,
      listId: options.listId,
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
  lists: () => request<TypingListsData>('/typing/lists', 'GET'),
  createList: (name: string, text: string) => {
    const body: TypingListBody = { name, text }
    return request<TypingCreateListData>('/typing/lists', 'POST', body)
  },
  deleteList: (id: string) => request(`/typing/lists/${id}`, 'DELETE'),
  articles: () => request('/typing/articles', 'GET'),
  createArticle: (title: string, body: string, translation: string) =>
    request('/typing/articles', 'POST', { title, body, translation }),
  article: (id: string) => request(`/typing/articles/${encodeURIComponent(id)}`, 'GET'),
  updateArticle: (id: string, title: string, body: string, translation: string) =>
    request(`/typing/articles/${encodeURIComponent(id)}`, 'PUT', { title, body, translation }),
  previewArticle: (id: string, body: string, translation: string) =>
    request(`/typing/articles/${encodeURIComponent(id)}/preview`, 'POST', { body, translation }),
  deleteArticle: (id: string) => request(`/typing/articles/${encodeURIComponent(id)}`, 'DELETE'),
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
