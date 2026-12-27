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

const SERVER_ERROR_MESSAGES: Record<string, string> = {
  'Book not found': '没有找到这本词书',
  'Word not found': '没有找到这个单词',
  'Unit not found': '没有找到这个单元',
  'Audio not found': '没有找到发音音频',
  'Invalid request body': '请求内容有误，请重试',
  'User not found': '账号不存在，请检查后重试',
  'Username already exists': '这个用户名已被占用',
  'Invalid credentials': '用户名或密码错误',
  'Invalid wechat code': '微信授权已失效，请重试'
}

function friendlyServerMessage(message: string): string {
  const text = message.trim()
  return SERVER_ERROR_MESSAGES[text] ?? message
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
    throw apiError('服务暂时不可用，请稍后重试', 0)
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
        const errMsg = detailMessage.length > 0 ? detailMessage : (body.error ?? '请求失败，请稍后重试')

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
                reject(networkError('网络连接失败，请检查网络后重试'))
                return
              }
            }
            promptSessionExpired()
          }
          const credentialMessage =
            isCredentialCall && errMsg !== 'Unauthorized' && errMsg !== '请求失败，请稍后重试'
              ? friendlyServerMessage(errMsg)
              : (isCredentialCall ? '登录失败，请检查账号或密码' : '登录已失效，请重新登录')
          reject(apiError(credentialMessage, 401))
          return
        }

        if (statusCode === 403) {
          const code = body.code === 'PERMISSION_DENIED' ? 'PERMISSION_DENIED' : 'BOOK_LOCKED'
          const forbiddenMessage =
            code === 'BOOK_LOCKED' || errMsg === 'BOOK_LOCKED'
              ? '当前词书需开通会员后使用'
              : (errMsg === 'PERMISSION_DENIED' || errMsg === '需要开通相应会员'
                ? '需要开通相应会员'
                : friendlyServerMessage(errMsg))
          reject(apiError(forbiddenMessage, 403, code))
          return
        }

        const error = apiError(friendlyServerMessage(errMsg), statusCode, body.code)
        const conflict = (body as { conflict?: unknown }).conflict
        if (conflict != null) error.conflict = conflict
        reject(error)
      },
      fail: () => {
        reject(networkError('网络连接失败，请检查网络后重试'))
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
