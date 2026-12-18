import { request } from '@/services/client'
import { buildQuery } from '@/utils/query'
import type { ApiResponse } from '@/types/auth'

export interface ChatSendData {
  userMessage: string
  aiResponse: string
  matchedWords?: string[]
  remainingFree?: number
}

export interface ChatQuotaData {
  remaining?: number
  limit?: number
  used?: number
}

export const chatAPI = {
  send(
    content: string,
    bookCode?: string,
    mode: 'free' | 'challenge' | 'roleplay' = 'free',
    scenario?: string
  ): Promise<ApiResponse<ChatSendData>> {
    return request<ChatSendData>('/chat/send', 'POST', {
      content,
      bookCode,
      mode,
      scenario
    })
  },

  quota(): Promise<ApiResponse<ChatQuotaData>> {
    return request<ChatQuotaData>('/chat/quota', 'GET')
  },

  history(page = 1, limit = 20): Promise<ApiResponse<unknown>> {
    return request<unknown>(`/chat/history?${buildQuery({ page, limit })}`, 'GET')
  }
}
