import { request } from '@/services/client'
import type { ApiResponse } from '@/types/auth'

export type FeedbackCategory = 'bug' | 'suggestion' | 'content' | 'payment' | 'other'

export interface FeedbackItem {
  id: string
  userId: string | null
  category: FeedbackCategory | string
  content: string
  contact: string
  status: string
  adminNote: string
  createdAt: string
  updatedAt: string
  resolvedAt: string | null
}

export interface SiteInfo {
  announcement: string
  featureFlags?: Record<string, boolean>
}

export const feedbackAPI = {
  create(category: FeedbackCategory, content: string, contact: string): Promise<ApiResponse<FeedbackItem>> {
    return request<FeedbackItem>('/feedback', 'POST', { category, content, contact })
  },
  mine(): Promise<ApiResponse<FeedbackItem[]>> {
    return request<FeedbackItem[]>('/feedback/mine', 'GET')
  },
  site(): Promise<ApiResponse<SiteInfo>> {
    return request<SiteInfo>('/public/site', 'GET')
  }
}
