import { request } from '@/api/client'
import { buildQuery } from '@/utils/query'
import type {
  Book,
  BookProgress,
  DailyStats,
  DueCount,
  ServerStats
} from '@/types/learning'
import type { ApiResponse } from '@/types/auth'

export const vocabularyAPI = {
  list(page = 1, limit = 20): Promise<ApiResponse<unknown>> {
    return request<unknown>(`/vocab?${buildQuery({ page, limit })}`, 'GET')
  },

  stats(): Promise<ApiResponse<ServerStats>> {
    return request<ServerStats>('/vocab/stats', 'GET')
  }
}

export const bookAPI = {
  list(): Promise<ApiResponse<Book[]>> {
    return request<Book[]>('/books', 'GET')
  },

  progress(code: string): Promise<ApiResponse<BookProgress>> {
    return request<BookProgress>(`/books/${encodeURIComponent(code)}/progress`, 'GET')
  },

  dueCount(code: string, type?: string): Promise<ApiResponse<DueCount>> {
    const query = buildQuery({ type })
    return request<DueCount>(
      `/books/${encodeURIComponent(code)}/due-count${query.length > 0 ? `?${query}` : ''}`,
      'GET'
    )
  }
}

export const statsAPI = {
  daily(): Promise<ApiResponse<DailyStats>> {
    return request<DailyStats>('/stats/daily', 'GET')
  }
}
