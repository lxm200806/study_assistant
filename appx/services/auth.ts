import { request, requestDirect } from '@/services/client'
import { buildQuery } from '@/utils/query'
import type { ApiResponse, AuthUser, LearnerInfo } from '@/types/auth'

export interface TokenResponse extends ApiResponse<unknown> {
  accessToken?: string
  refreshToken?: string
  user?: AuthUser
}

export interface SetActiveStudentResponse extends ApiResponse<unknown> {
  user?: AuthUser
  learner?: LearnerInfo
}

export interface AccountBindings {
  phone: string | null
  phoneMasked: string | null
  isGuest: boolean
  wechat: {
    bound: boolean
    unionIdBound: boolean
    miniProgramBound: boolean
    officialAccountBound: boolean
    websiteAppBound: boolean
    nickname: string | null
    avatarUrl: string | null
    profileUpdatedAt: string | null
  }
}

export interface AccountBindingSummary {
  displayName: string
  isGuest: boolean
  phoneMasked: string | null
  wechatBound: boolean
  learners: number
  paidOrders: number
  hasMembership: boolean
  zhidou: number
  createdAt: string
}

export interface BindingConflict {
  field: 'phone' | 'wechat'
  token: string
  current: AccountBindingSummary
  other: AccountBindingSummary
}

export interface BindingResult {
  bound: boolean
  user?: AuthUser
}

export interface BindingConflictResolution {
  kept: 'current' | 'other'
  user: AuthUser
  accessToken?: string
  refreshToken?: string
}

export const authAPI = {
  wechat(code: string): Promise<TokenResponse> {
    return requestDirect<TokenResponse>('/auth/wechat', 'POST', { code })
  },

  wechatLoginUrl(mode: 'web' | 'oa'): Promise<ApiResponse<{ url: string }>> {
    return requestDirect<ApiResponse<{ url: string }>>(
      `/auth/wechat/url?${buildQuery({ mode })}`,
      'GET'
    )
  },

  wechatExchange(ticket: string): Promise<TokenResponse> {
    return requestDirect<TokenResponse>('/auth/wechat/exchange', 'POST', { ticket })
  },

  wechatBindUrl(redirect: string, mode?: 'web' | 'oa'): Promise<ApiResponse<{ url: string; mode?: string }>> {
    const query = mode != null
      ? `${buildQuery({ redirect })}&mode=${encodeURIComponent(mode)}`
      : buildQuery({ redirect })
    return request<{ url: string; mode?: string }>(
      `/auth/wechat/bind-url?${query}`,
      'GET'
    )
  },

  wechatBind(ticket: string): Promise<ApiResponse<BindingResult>> {
    return request<BindingResult>('/auth/wechat/bind', 'POST', { ticket })
  },

  bindings(): Promise<ApiResponse<AccountBindings>> {
    return request<AccountBindings>('/auth/bindings', 'GET')
  },

  phoneLoginSendCode(phone: string): Promise<ApiResponse<{ cooldownMs: number; tomorrow: boolean }>> {
    return requestDirect('/auth/phone/login/send-code', 'POST', { phone })
  },

  loginByPhone(phone: string, code: string): Promise<TokenResponse> {
    return requestDirect<TokenResponse>('/auth/phone/login', 'POST', { phone, code })
  },

  bindPhoneSendCode(phone: string): Promise<ApiResponse<{ cooldownMs: number; tomorrow: boolean }>> {
    return requestDirect('/auth/bindings/phone/send-code', 'POST', { phone })
  },

  bindPhoneBySms(phone: string, code: string): Promise<ApiResponse<BindingResult>> {
    return request<BindingResult>('/auth/bindings/phone', 'POST', { phone, code })
  },

  bindPhoneByWechat(code: string): Promise<ApiResponse<BindingResult>> {
    return request<BindingResult>('/auth/bindings/phone/wechat', 'POST', { code })
  },

  bindWechatByMiniProgram(code: string): Promise<ApiResponse<BindingResult>> {
    return request<BindingResult>('/auth/bindings/wechat/mp', 'POST', { code })
  },

  resolveBindingConflict(
    token: string,
    action: 'keep_current' | 'keep_other'
  ): Promise<ApiResponse<BindingConflictResolution>> {
    return request<BindingConflictResolution>('/auth/bindings/conflict', 'POST', { token, action })
  },

  bindPhone(phone: string, code: string): Promise<TokenResponse> {
    return request<TokenResponse>('/auth/guest/phone', 'POST', { phone, code })
  },

  login(username: string, password: string, code?: string): Promise<TokenResponse> {
    const body: Record<string, string> = { username, password }
    if (code != null && code.length > 0) body.code = code
    return requestDirect<TokenResponse>('/auth/login', 'POST', body)
  },

  checkUsername(username: string): Promise<ApiResponse<{ available: boolean; cooldownMs: number; tomorrow: boolean }>> {
    return requestDirect('/auth/username/check', 'POST', { username })
  },

  sendSms(phone: string): Promise<ApiResponse<{ cooldownMs: number; tomorrow: boolean }>> {
    return requestDirect('/auth/sms/send', 'POST', { phone })
  },

  register(username: string, password: string, phone?: string, code?: string): Promise<TokenResponse> {
    const body: Record<string, string> = { username, password }
    if (phone != null && phone.length > 0) body.phone = phone
    if (code != null && code.length > 0) body.code = code
    return requestDirect<TokenResponse>('/auth/register', 'POST', body)
  },

  profile(): Promise<ApiResponse<AuthUser>> {
    return request<AuthUser>('/auth/profile', 'GET')
  },

  updateProfile(displayName: string): Promise<ApiResponse<unknown>> {
    return request<unknown>('/auth/profile', 'PUT', { displayName })
  },

  logout(): Promise<ApiResponse<unknown>> {
    return request<unknown>('/auth/logout', 'POST')
  },

  onboard(subject?: string): Promise<ApiResponse<unknown>> {
    const body: Record<string, string> = {}
    if (subject != null && subject.length > 0) body.subject = subject
    return request<unknown>('/auth/onboard', 'POST', body)
  },

  setSubject(subject: string): Promise<ApiResponse<unknown>> {
    return request<unknown>('/auth/subject', 'PUT', { subject })
  },

  setRole(role: 'parent' | 'student', studentId?: string): Promise<ApiResponse<unknown>> {
    const body: Record<string, string> = { role }
    if (studentId != null && studentId.length > 0) body.studentId = studentId
    return request<unknown>('/auth/role', 'PUT', body)
  },

  students(): Promise<ApiResponse<LearnerInfo[]>> {
    return request<LearnerInfo[]>('/auth/students', 'GET')
  },

  createStudent(name: string): Promise<ApiResponse<unknown>> {
    return request<unknown>('/auth/students', 'POST', { name })
  },

  setActiveStudent(studentId: string): Promise<SetActiveStudentResponse> {
    return requestDirect<SetActiveStudentResponse>('/auth/students/active', 'PUT', { studentId })
  },

  renameStudent(id: string, name: string): Promise<ApiResponse<unknown>> {
    return request<unknown>(`/auth/students/${id}`, 'PUT', { name })
  },

  archiveStudent(id: string): Promise<ApiResponse<unknown>> {
    return request<unknown>(`/auth/students/${id}`, 'DELETE')
  }
}
