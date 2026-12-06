import { request } from '@/services/client'
import { buildQuery } from '@/utils/query'
import type { ApiResponse } from '@/types/auth'
import type { Vocabulary } from '@/types/learning'

export interface QuizAnswerItem {
  wordId: string
  isCorrect: boolean
}

export interface QuizResult {
  total: number
  correct: number
  accuracy: number
}

export const quizAPI = {
  words(bookCode: string, count = 10): Promise<ApiResponse<Vocabulary[]>> {
    return request<Vocabulary[]>(
      `/training/quiz/words?${buildQuery({ bookCode, count })}`,
      'GET'
    )
  },

  submit(bookCode: string, items: QuizAnswerItem[]): Promise<ApiResponse<QuizResult>> {
    return request<QuizResult>('/training/quiz/submit', 'POST', { bookCode, items })
  }
}
