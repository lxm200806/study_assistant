import { request } from './client'
import { buildQuery } from '@/utils/query'
import type {
  ScreeningAnswerBody,
  ScreeningAnswerData,
  ScreeningQueueData,
  ScreeningQueueQuery
} from '@/types/api-contract'

export const screeningAPI = {
  queue: (bookCode: string, skill: ScreeningQueueQuery['skill'], count: number) => {
    const safeCount = Math.min(100, Math.max(1, Math.floor(count)))
    const query = buildQuery({ bookCode, skill, count: safeCount })
    return request<ScreeningQueueData>(`/screening/queue?${query}`, 'GET')
  },
  answer: (body: ScreeningAnswerBody) =>
    request<ScreeningAnswerData>('/screening/answer', 'POST', body)
}
