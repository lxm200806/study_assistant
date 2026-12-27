import { getApiBaseUrl, REQUEST_TIMEOUT } from '@/config/env'
import { getStored, removeStored, setStored } from '@/platform/storage'
import type { ApiResponse } from '@/types/auth'

export function getAuthToken(): string | null {
  const token = getStored<string>('accessToken')
  return token == null || token.length === 0 ? null : token
}

type ApiError = Error & {
  status?: number
  network?: boolean
  code?: string
  conflict?: unknown
}

function apiError(message: string, status?: number, code?: string): ApiError {
  const error = new Error(message) as ApiError
  if (status != null) error.status = status
  if (code != null && code.length > 0) error.code = code
  return error
}

function networkError(message: string): ApiError {
  const error = apiError(message)
  error.network = true
  return error
}

function clearLocalSession(): void {
  removeStored('accessToken')
  removeStored('refreshToken')
  removeStored('user')
}

function currentRoutePath(): string {
  try {
    const pages = getCurrentPages()
    const cur = pages[pages.length - 1] as { route?: string } | undefined
    return cur?.route != null ? `/${cur.route}` : ''
  } catch (_) {
    return ''
  }
}

let sessionExpiredPromptOpen = false

/** 会话失效：清本地登录态，回到登录页（全局只弹一次）。 */
export function promptSessionExpired(message = '登录已失效，请重新登录后再继续。'): void {
  if (sessionExpiredPromptOpen) return
  const path = currentRoutePath()
  if (path.includes('/pages/login/login') || path.includes('/pages/register/register')) {
    clearLocalSession()
    return
  }
  sessionExpiredPromptOpen = true
  clearLocalSession()
  uni.showModal({
    title: '需要重新登录',
    content: message,
    showCancel: false,
    confirmText: '去登录',
    success: () => {
      uni.reLaunch({
        url: '/pages/login/login',
        complete: () => {
          sessionExpiredPromptOpen = false
        }
      })
    },
    fail: () => {
      sessionExpiredPromptOpen = false
      uni.reLaunch({ url: '/pages/login/login' })
    }
  })
}

const AUTH_CREDENTIAL_PATHS = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/wechat', '/auth/wechat/exchange']
let refreshInFlight: Promise<boolean> | null = null
let refreshFailedByNetwork = false

function getRefreshToken(): string | null {
  const token = getStored<string>('refreshToken')
  return token == null || token.length === 0 ? null : token
}

export async function tryRefreshAccessToken(): Promise<boolean> {
  const refreshToken = getRefreshToken()
  if (refreshToken == null) return false
  if (refreshInFlight != null) return refreshInFlight

  refreshFailedByNetwork = false
  refreshInFlight = (async (): Promise<boolean> => {
    try {
      const result = await request<unknown>('/auth/refresh', 'POST', { refreshToken }, undefined, {
        skipAuthHandler: true
      })
      if (result.accessToken != null && result.accessToken.length > 0) {
        setStored('accessToken', result.accessToken)
        if (result.refreshToken != null && result.refreshToken.length > 0) {
          setStored('refreshToken', result.refreshToken)
        }
        return true
      }
      return false
    } catch (error) {
      const failure = error as ApiError
      refreshFailedByNetwork = failure.network === true || (failure.status ?? 0) >= 500
      return false
    } finally {
      refreshInFlight = null
    }
  })()

  return refreshInFlight
}

export interface RequestOptions {
  skipAuthHandler?: boolean
  _retried?: boolean
}

function headerValue(headers: Record<string, string>, key: string): string {
  const value = headers[key] ?? headers[key.toLowerCase()]
  return value == null ? '' : String(value)
}

export async function request<T>(
  url: string,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET',
  data?: unknown,
  headers?: Record<string, string>,
  options: RequestOptions = {}
): Promise<ApiResponse<T>> {
  const baseUrl = getApiBaseUrl()
  if (baseUrl.length === 0) {
    throw apiError('未配置 API 地址', 0)
  }
  const token = getAuthToken()
  const requestHeaders: Record<string, string> = { 'Content-Type': 'application/json' }
  if (headers != null) {
    const keys = Object.keys(headers)
    for (let i = 0; i < keys.length; i++) requestHeaders[keys[i]] = headers[keys[i]]
  }
  if (token != null) requestHeaders.Authorization = `Bearer ${token}`

  return new Promise<ApiResponse<T>>((resolve, reject) => {
    uni.request({
      url: `${baseUrl}${url}`,
      method,
      timeout: REQUEST_TIMEOUT,
      header: requestHeaders,
      data: data == null ? undefined : JSON.stringify(data),
      success: async (res: any) => {
        const statusCode = Number(res.statusCode ?? 0)
        if (statusCode === 200 || statusCode === 201) {
          resolve((res.data ?? {}) as ApiResponse<T>)
          return
        }

        const body = (res.data ?? {}) as ApiResponse<T>
        const detailMessage = extractValidationMessage(body)
        const errMsg = detailMessage.length > 0 ? detailMessage : (body.error ?? 'Request failed')

        if (statusCode === 401) {
          const isCredentialCall = AUTH_CREDENTIAL_PATHS.indexOf(url) >= 0
          if (options.skipAuthHandler !== true && !isCredentialCall) {
            if (options._retried !== true) {
              const refreshed = await tryRefreshAccessToken()
              if (refreshed) {
                try {
                  resolve(
                    await request<T>(url, method, data, headers, {
                      ...options,
                      _retried: true
                    })
                  )
                  return
                } catch (retryErr) {
                  reject(retryErr)
                  return
                }
              }
              if (refreshFailedByNetwork) {
                reject(networkError('Network error'))
                return
              }
            }
            promptSessionExpired()
          }
          reject(apiError(`Unauthorized: ${errMsg}`, 401))
          return
        }

        if (statusCode === 403) {
          const code = body.code === 'PERMISSION_DENIED' ? 'PERMISSION_DENIED' : 'BOOK_LOCKED'
          reject(apiError(`${code}: ${errMsg}`, 403, code))
          return
        }

        const error = apiError(errMsg, statusCode, body.code)
        const conflict = (body as { conflict?: unknown }).conflict
        if (conflict != null) error.conflict = conflict
        reject(error)
      },
      fail: (err: any) => {
        reject(networkError(err?.errMsg != null ? String(err.errMsg) : 'Network error'))
      }
    })
  })
}

function extractValidationMessage<T>(body: ApiResponse<T>): string {
  if (body.code === 'INVALID_REQUEST' && Array.isArray(body.details)) {
    const messages: string[] = []
    for (let i = 0; i < body.details.length; i++) {
      const item = body.details[i]
      if (item != null && typeof item.message === 'string' && item.message.length > 0) {
        messages.push(item.message)
      }
    }
    return messages.join('；')
  }
  return ''
}

/** 直返响应（登录 token、语文接口等）使用：调用方拿到响应体本身。 */
export function requestDirect<T>(
  url: string,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET',
  data?: unknown,
  headers?: Record<string, string>,
  options: RequestOptions = {}
): Promise<T> {
  return request<T>(url, method, data, headers, options) as unknown as Promise<T>
}

export function saveTokenPair(accessToken?: string, refreshToken?: string): void {
  if (accessToken != null && accessToken.length > 0) setStored('accessToken', accessToken)
  if (refreshToken != null && refreshToken.length > 0) setStored('refreshToken', refreshToken)
}

export function clearTokenPair(): void {
  clearLocalSession()
}
