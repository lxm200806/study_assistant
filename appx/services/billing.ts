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

export type WechatPayChannel = 'native' | 'h5' | 'jsapi' | 'miniprogram'

export interface WechatJsapiPayParams {
  appId: string
  timeStamp: string
  nonceStr: string
  package: string
  signType: 'RSA'
  paySign: string
}

export interface WechatPaymentData {
  channel: WechatPayChannel
  appid: string
  prepayId: string
  codeUrl?: string
  h5Url?: string
  qrCodeDataUrl?: string
  jsapi?: WechatJsapiPayParams
}

export const billingAPI = {
  plans(): Promise<ApiResponse<BillingPlan[]>> {
    return request<BillingPlan[]>('/billing/plans', 'GET')
  },

  createOrder(planCode: string, groupId?: string, quantity?: number): Promise<ApiResponse<PaymentOrder>> {
    const body: { planCode: string; groupId?: string; quantity?: number } = { planCode }
    if (groupId != null && groupId.length > 0) body.groupId = groupId
    if (quantity != null && quantity > 0) body.quantity = quantity
    return request<PaymentOrder>('/billing/orders', 'POST', body)
  },

  payOrder(id: string): Promise<ApiResponse<PaymentOrder>> {
    return request<PaymentOrder>(`/billing/orders/${id}/pay`, 'POST', { provider: 'mock' })
  },

  order(id: string): Promise<ApiResponse<PaymentOrder>> {
    return request<PaymentOrder>(`/billing/orders/${encodeURIComponent(id)}`, 'GET')
  },

  wechatPay(id: string, channel: WechatPayChannel): Promise<ApiResponse<WechatPaymentData>> {
    return request<WechatPaymentData>(
      `/billing/orders/${encodeURIComponent(id)}/wechat-pay`,
      'POST',
      { channel }
    )
  }
}
