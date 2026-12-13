import { request } from '@/services/client'
import type { ApiResponse } from '@/types/auth'

export interface ZhiDouStatus {
  balance: number
  member: boolean
  canPlay: boolean
}

export interface ZhiDouEntry {
  id: string
  delta: number
  balanceAfter: number
  reason: string
  note: string
  word: string
  title: string
  createdAt: string
}

export const zhidouAPI = {
  status(): Promise<ApiResponse<ZhiDouStatus>> {
    return request<ZhiDouStatus>('/zhidou', 'GET')
  },
  ledger(): Promise<ApiResponse<ZhiDouEntry[]>> {
    return request<ZhiDouEntry[]>('/zhidou/ledger', 'GET')
  }
}

export async function ensureCanPlay(): Promise<ZhiDouStatus | null> {
  const result = await zhidouAPI.status()
  const data = result.data ?? null
  if (data != null && !data.canPlay) {
    uni.showToast({ title: '知豆用完了，明天会再送，也可以开通会员', icon: 'none' })
  }
  return data
}
