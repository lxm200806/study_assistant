const TOKEN_KEY = 'adminToken'

export function token() {
  return sessionStorage.getItem(TOKEN_KEY) || ''
}

export function setToken(value: string | null) {
  if (value) sessionStorage.setItem(TOKEN_KEY, value)
  else sessionStorage.removeItem(TOKEN_KEY)
}

export class AdminAuthError extends Error {}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers)
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const current = token()
  if (current) headers.set('Authorization', `Bearer ${current}`)
  const res = await fetch(path, { ...options, headers })
  const body = await res.json().catch(() => null)
  if (res.status === 401 || res.status === 403) {
    setToken(null)
    throw new AdminAuthError(res.status === 403 ? '需要管理员账号' : '登录已失效')
  }
  if (!res.ok) throw new Error((body && (body.error as string)) || '请求失败')
  return (body && body.data) as T
}
