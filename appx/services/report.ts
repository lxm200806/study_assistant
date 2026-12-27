import { request } from '@/services/client'
import type { ApiResponse } from '@/types/auth'
import { buildQuery } from '@/utils/query'

export interface WeekSummary {
  activeDays: number
  minutes: number
  newWords: number
  remembered: number
  practicedWords: number
  accuracy: number | null
}

export interface WeeklyReport {
  weekStart: string
  weekEnd: string
  isCurrent: boolean
  streak: number
  current: WeekSummary
  previous: WeekSummary
  days: Array<{ date: string; words: number; minutes: number }>
  stuckWords: Array<{ wordId: string; word: string; meaning: string; wrong: number }>
  advice: { type: 'start' | 'dictation' | 'more_days' | 'keep'; text: string; wordIds: string[] }
}

export const reportAPI = {
  weekly(week?: string): Promise<ApiResponse<WeeklyReport>> {
    const query = buildQuery({ week })
    return request<WeeklyReport>(`/stats/weekly-report${query.length > 0 ? `?${query}` : ''}`, 'GET')
  }
}
