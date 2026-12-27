import { request } from '@/services/client'
import type { ApiResponse } from '@/types/auth'

export interface GradedReading {
  id: string
  level: string
  title: string
  body: string
}

export interface ReadingUnknownWord {
  wordId: string
  word: string
  meaning: string
  count: number
  lists: string[]
}

export interface ReadingAnalysis {
  needTest: boolean
  coverage?: number
  level?: 'easy' | 'comfortable' | 'supported' | 'hard'
  tokens?: number
  unknownCount?: number
  vocabulary?: number
  locked?: boolean
  unknownWords?: ReadingUnknownWord[]
  lists?: Array<{ code: string; label: string; size: number; known: number }>
}

export const readingAPI = {
  passages(): Promise<ApiResponse<GradedReading[]>> {
    return request<GradedReading[]>('/reading/passages', 'GET')
  },

  analyze(text: string): Promise<ApiResponse<ReadingAnalysis>> {
    return request<ReadingAnalysis>('/reading/analyze', 'POST', { text })
  }
}
