import { request } from './client'
import type {
  ScreeningAnswerBody,
  ScreeningAnswerData,
  ScreeningQueueData,
  ScreeningQueueQuery
} from '@/types/api-contract'

export const screeningAPI = {
  queue: (bookCode: string, skill: ScreeningQueueQuery['skill'], count: number) => {
    const safeCount = Math.min(100, Math.max(1, Math.floor(count)))
    const params = new URLSearchParams({
      bookCode,
      skill,
      count: String(safeCount)
    })
    return request<ScreeningQueueData>(`/screening/queue?${params.toString()}`, 'GET')
  },
  answer: (body: ScreeningAnswerBody) =>
    request<ScreeningAnswerData>('/screening/answer', 'POST', body)
}
