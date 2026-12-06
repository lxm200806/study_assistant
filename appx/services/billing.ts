import { request } from '@/services/client'
import type { ApiResponse } from '@/types/auth'

export interface BillingPlan {
  code: string
  name: string
  kind?: string
  subject?: string
  description?: string
  days: number
  priceCents: number
  creditAmount?: number
  active?: boolean
  sortOrder?: number
}

export interface PaymentOrder {
  id: string
  planCode: string
  amountCents: number
  status: string
  provider: string
  channel?: string | null
  paidAt?: string | null
}

export const billingAPI = {
  plans(): Promise<ApiResponse<BillingPlan[]>> {
    return request<BillingPlan[]>('/billing/plans', 'GET')
  },

  createOrder(planCode: string): Promise<ApiResponse<PaymentOrder>> {
    return request<PaymentOrder>('/billing/orders', 'POST', { planCode })
  },

  payOrder(id: string): Promise<ApiResponse<PaymentOrder>> {
    return request<PaymentOrder>(`/billing/orders/${id}/pay`, 'POST', { provider: 'mock' })
  }
}
