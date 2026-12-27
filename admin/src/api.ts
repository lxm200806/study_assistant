const TOKEN_KEY = 'adminToken'
const ROLE_KEY = 'adminRole'

export function token() {
  return sessionStorage.getItem(TOKEN_KEY) || ''
}

export function setToken(value: string | null) {
  if (value) sessionStorage.setItem(TOKEN_KEY, value)
  else sessionStorage.removeItem(TOKEN_KEY)
}

export function storedRole() {
  return sessionStorage.getItem(ROLE_KEY) || ''
}

export function setStoredRole(value: string | null) {
  if (value) sessionStorage.setItem(ROLE_KEY, value)
  else sessionStorage.removeItem(ROLE_KEY)
}

export class AdminAuthError extends Error {}

export class AdminApiError extends Error {
  status: number
  code: string

  constructor(message: string, status: number, code = '') {
    super(message)
    this.status = status
    this.code = code
  }
}

const CODE_MESSAGES: Record<string, string> = {
  ADMIN_REQUIRED: '需要管理员账号',
  ADMIN_ROLE_FORBIDDEN: '当前管理员角色无权执行该操作',
  ADMIN_IP_FORBIDDEN: '当前 IP 不在管理后台白名单内',
  PERMISSION_DENIED: '没有权限执行该操作',
  INVALID_ADMIN_PASSWORD: '管理员密码不正确',
  INVALID_TWO_FACTOR_CODE: '两步验证码不正确'
}

function resolveErrorMessage(status: number, body: Record<string, unknown> | null): string {
  const code = typeof body?.code === 'string' ? body.code : ''
  if (code && CODE_MESSAGES[code]) return CODE_MESSAGES[code]
  const error = typeof body?.error === 'string' ? body.error : ''
  if (error === 'Admin access required') return '需要管理员账号'
  if (error === 'Forbidden') return '没有权限执行该操作'
  if (error) return error
  return status === 401 ? '登录已失效' : '请求失败'
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers)
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const current = token()
  if (current) headers.set('Authorization', `Bearer ${current}`)
  const res = await fetch(path, { ...options, headers })
  const body = await res.json().catch(() => null)
  if (res.status === 401) {
    setToken(null)
    setStoredRole(null)
    throw new AdminAuthError('登录已失效')
  }
  if (!res.ok) {
    throw new AdminApiError(
      resolveErrorMessage(res.status, body),
      res.status,
      typeof body?.code === 'string' ? body.code : ''
    )
  }
  return (body && body.data) as T
}

function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback
  const utf8 = header.match(/filename\*=UTF-8''([^;]+)/i)
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1])
    } catch {
      return fallback
    }
  }
  const plain = header.match(/filename="?([^";]+)"?/i)
  return plain?.[1] || fallback
}

/** 下载后台导出的 CSV 文件；遇到 401 统一抛 AdminAuthError。 */
export async function downloadApi(path: string, fallbackName: string): Promise<void> {
  const headers = new Headers()
  const current = token()
  if (current) headers.set('Authorization', `Bearer ${current}`)
  const res = await fetch(path, { headers })
  if (res.status === 401) {
    setToken(null)
    setStoredRole(null)
    throw new AdminAuthError('登录已失效')
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new AdminApiError(
      resolveErrorMessage(res.status, body),
      res.status,
      typeof body?.code === 'string' ? body.code : ''
    )
  }
  const blob = await res.blob()
  const filename = filenameFromDisposition(res.headers.get('Content-Disposition'), fallbackName)
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
