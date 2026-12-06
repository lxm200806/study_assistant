import { request } from '@/services/client'
import { buildQuery } from '@/utils/query'
import type { ApiResponse } from '@/types/auth'

export interface MissingSummaryItem {
  bookCode: string
  bookName: string
  wordCount: number
  missingCount: number
  parseErrorCount: number
  issueCount: number
}

export interface MissingWordItem {
  id: string
  word: string
  meaning?: string
  englishMeaning?: string
  phonetic?: string
  bookCode?: string
  bookName?: string
  issueType?: string
}

export interface MissingWordsData {
  items: MissingWordItem[]
  total: number
  page: number
  limit: number
}

export const adminAPI = {
  missingSummary(): Promise<ApiResponse<MissingSummaryItem[]>> {
    return request<MissingSummaryItem[]>('/admin/vocabulary/missing/summary', 'GET')
  },

  missingWords(options: {
    bookCode?: string
    page?: number
    limit?: number
    issueType?: string
  }): Promise<ApiResponse<MissingWordsData>> {
    return request<MissingWordsData>(
      `/admin/vocabulary/missing?${buildQuery({
        bookCode: options.bookCode,
        page: options.page ?? 1,
        limit: options.limit ?? 50,
        issueType: options.issueType
      })}`,
      'GET'
    )
  }
}
