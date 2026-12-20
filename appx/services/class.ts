import { request } from '@/services/client'
import type { ApiResponse } from '@/types/auth'

export interface ClassGroupSummary {
  id: string
  name: string
  inviteCode: string
  capacity: number
  memberCount: number
  vipMonthQuota: number
  vipYearQuota: number
}

export interface ClassMembershipSummary {
  id: string
  groupId: string
  groupName: string
  ownerUsername: string
  ownerDisplayName: string
  joinedAt: string
  vipActive: boolean
  vipExpiresAt: string | null
}

export interface ClassMeData {
  ownerEnabled: boolean
  ownedGroups: ClassGroupSummary[]
  groupLimit: number
  groupUsed: number
  memberships: ClassMembershipSummary[]
}

export interface ClassMemberView {
  id: string
  accountId: string
  username: string
  displayName: string
  joinedAt: string
  vipActive: boolean
  vipExpiresAt: string | null
}

export interface ClassVipCodeView {
  id: string
  code: string
  memberId: string
  memberUsername: string
  days: number
  status: string
  createdAt: string
  redeemedAt: string | null
}

export interface ClassCapacityOrder {
  id: string
  planCode: string
  members: number
  amountCents: number
  status: string
  createdAt: string
  paidAt: string | null
}

export interface ClassCapacityCode {
  id: string
  code: string
  groupId: string
  members: number
  status: string
  createdAt: string
  redeemedAt: string | null
}

export interface ClassCapacityRedeemResult {
  groupId: string
  code: string
  members: number
  capacity: number
}

export interface ClassVipCodeOrder {
  id: string
  planCode: string
  type: 'month' | 'year'
  quantity: number
  amountCents: number
  status: string
  createdAt: string
  paidAt: string | null
}

export interface OwnedClassGroupData {
  group: ClassGroupSummary
  ownerEnabled: boolean
  members: ClassMemberView[]
  codes: ClassVipCodeView[]
  capacityOrders: ClassCapacityOrder[]
  capacityCodes: ClassCapacityCode[]
  vipCodeOrders: ClassVipCodeOrder[]
  purchasedCapacityMembers: number[]
}

export interface ClassVipCodePackage {
  type: 'month' | 'year'
  quantity: number
  code: string
  name: string
  description: string
  days: number
  priceCents: number
  originalPriceCents: number
}

export interface ClassRedeemResult {
  groupId: string
  memberId: string
  days: number
  vipExpiresAt: string
  vipActive: boolean
}

export interface ClassCapacityPackage {
  code: string
  name: string
  description: string
  kind: string
  subject: string
  members: number
  priceCents: number
}

export const classAPI = {
  capacityPlans(): Promise<ApiResponse<ClassCapacityPackage[]>> {
    return request<ClassCapacityPackage[]>('/class/capacity-plans', 'GET')
  },

  vipCodePlans(): Promise<ApiResponse<ClassVipCodePackage[]>> {
    return request<ClassVipCodePackage[]>('/class/vip-code-plans', 'GET')
  },

  me(): Promise<ApiResponse<ClassMeData>> {
    return request<ClassMeData>('/class/me', 'GET')
  },

  createGroup(name: string): Promise<ApiResponse<ClassGroupSummary>> {
    return request<ClassGroupSummary>('/class/groups', 'POST', { name })
  },

  ownedGroup(id: string): Promise<ApiResponse<OwnedClassGroupData>> {
    return request<OwnedClassGroupData>(`/class/groups/${encodeURIComponent(id)}`, 'GET')
  },

  createVipCode(
    groupId: string,
    memberId: string,
    type: 'month' | 'year'
  ): Promise<ApiResponse<ClassVipCodeView>> {
    return request<ClassVipCodeView>(
      `/class/groups/${encodeURIComponent(groupId)}/vip-codes`,
      'POST',
      { memberId, type }
    )
  },

  removeMember(groupId: string, memberId: string): Promise<ApiResponse<unknown>> {
    return request<unknown>(
      `/class/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberId)}`,
      'DELETE'
    )
  },

  join(inviteCode: string): Promise<ApiResponse<ClassMembershipSummary>> {
    return request<ClassMembershipSummary>('/class/join', 'POST', { inviteCode })
  },

  leave(groupId: string): Promise<ApiResponse<unknown>> {
    return request<unknown>('/class/leave', 'POST', { groupId })
  },

  redeem(code: string): Promise<ApiResponse<ClassRedeemResult>> {
    return request<ClassRedeemResult>('/class/vip-codes/redeem', 'POST', { code })
  },

  redeemCapacityCode(groupId: string, code: string): Promise<ApiResponse<ClassCapacityRedeemResult>> {
    return request<ClassCapacityRedeemResult>('/class/capacity-codes/redeem', 'POST', {
      groupId,
      code
    })
  }
}
