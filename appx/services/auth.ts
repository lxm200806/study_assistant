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

  wechatBindUrl(redirect: string): Promise<ApiResponse<{ url: string }>> {
    return request<{ url: string }>(
      `/auth/wechat/bind-url?${buildQuery({ redirect })}`,
      'GET'
    )
  },

  wechatBind(ticket: string): Promise<ApiResponse<{ bound: boolean }>> {
    return request<{ bound: boolean }>('/auth/wechat/bind', 'POST', { ticket })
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
