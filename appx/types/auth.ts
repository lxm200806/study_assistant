export type AccountType = 'parent' | 'student'
export type ActiveRole = 'parent' | 'student'
export type Subject = 'english' | 'chinese'

export interface LearnerInfo {
  id: string
  name: string
  activeSubject?: string
}

export interface AuthUser {
  id: string
  username: string
  isAdmin?: boolean
  isGuest?: boolean
  hasOnboarded?: boolean
  plan?: string
  activeSubject?: Subject
  accountType?: AccountType
  activeRole?: ActiveRole
  displayName?: string
  activeLearnerId?: string | null
  learner?: LearnerInfo | null
  children?: LearnerInfo[]
}

export interface ApiResponse<T = unknown> {
  success?: boolean
  data?: T
  error?: string
  code?: string
  conflict?: unknown
  details?: Array<{ path?: string; message?: string }>
  accessToken?: string
  refreshToken?: string
  user?: AuthUser
  learner?: LearnerInfo
}
