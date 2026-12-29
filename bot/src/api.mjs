/** 学员端接口客户端：登录、令牌刷新、限流重试与学习相关接口。 */

export const sleep = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)))

export class ApiError extends Error {
  constructor(status, message, { code, retryAfterMs } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.retryAfterMs = retryAfterMs
  }
}

function parseRetryAfterMs(headers) {
  const retryAfter = headers.get('retry-after')
  if (retryAfter != null) {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
  }
  const reset = headers.get('ratelimit-reset')
  if (reset != null) {
    const seconds = Number(reset)
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000 - Date.now())
  }
  return undefined
}

async function httpJson({ apiBase, method, path, token, body, headers: extraHeaders, timeoutMs = 30_000 }) {
  let response
  try {
    response = await fetch(`${apiBase}${path}`, {
      method,
      headers: {
        ...(extraHeaders || {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs)
    })
  } catch (error) {
    throw new ApiError(0, `网络错误：${error?.message || error}`)
  }
  const text = await response.text()
  let payload = null
  try {
    payload = text ? JSON.parse(text) : null
  } catch {
    payload = null
  }
  if (!response.ok) {
    const message = payload?.error || payload?.message || `HTTP ${response.status}`
    throw new ApiError(response.status, String(message), {
      code: payload?.code,
      retryAfterMs: parseRetryAfterMs(response.headers)
    })
  }
  return payload
}

/** 后台控制通道：拉取控制项（X-Bot-Token 与 api 的 BOT_CONTROL_TOKEN 匹配）。 */
export async function fetchBotControl({ apiBase, token, timeoutMs = 10_000 }) {
  const payload = await httpJson({
    apiBase,
    method: 'GET',
    path: '/bot/control',
    headers: { 'X-Bot-Token': token },
    timeoutMs
  })
  return payload?.data ?? null
}

/** 后台控制通道：上报今日状态心跳。 */
export async function postBotStatus({ apiBase, token, status, timeoutMs = 10_000 }) {
  await httpJson({
    apiBase,
    method: 'POST',
    path: '/bot/status',
    headers: { 'X-Bot-Token': token },
    body: status,
    timeoutMs
  })
}

/** 登录节流门：所有账号共享排队登录（服务端 authLogin 按 IP+用户名 分桶，10 次 / 15 分钟 / 账号）。 */
export class LoginGate {
  constructor({ intervalMs = 95_000, state, onStateChange } = {}) {
    this.intervalMs = intervalMs
    this.state = state
    this.onStateChange = onStateChange
    this.chain = Promise.resolve()
  }

  run(fn) {
    const task = this.chain.then(async () => {
      const wait = Math.max(0, (this.state.nextLoginAt || 0) - Date.now())
      if (wait > 0) await sleep(wait)
      try {
        const result = await fn()
        this.state.nextLoginAt = Date.now() + this.intervalMs
        return result
      } catch (error) {
        const waitMs =
          error?.status === 429
            ? Math.max(error.retryAfterMs ?? 60_000, this.intervalMs)
            : this.intervalMs
        this.state.nextLoginAt = Date.now() + waitMs
        throw error
      } finally {
        this.onStateChange?.()
      }
    })
    this.chain = task.then(() => {}, () => {})
    return task
  }
}

export class AccountApi {
  constructor({ config, username, getTokens, setTokens, loginGate }) {
    this.apiBase = config.apiBase
    this.username = username
    this.password = config.password
    this.getTokens = getTokens
    this.setTokens = setTokens
    this.loginGate = loginGate
  }

  async doLogin() {
    const payload = await httpJson({
      apiBase: this.apiBase,
      method: 'POST',
      path: '/auth/login',
      body: { username: this.username, password: this.password }
    })
    const tokens = { accessToken: payload?.accessToken, refreshToken: payload?.refreshToken }
    if (!tokens.accessToken) throw new ApiError(500, '登录响应缺少 accessToken')
    this.setTokens(tokens)
    return tokens
  }

  login() {
    return this.loginGate ? this.loginGate.run(() => this.doLogin()) : this.doLogin()
  }

  async doRefresh() {
    const tokens = this.getTokens()
    if (!tokens?.refreshToken) throw new ApiError(401, '缺少 refreshToken')
    try {
      const payload = await httpJson({
        apiBase: this.apiBase,
        method: 'POST',
        path: '/auth/refresh',
        body: { refreshToken: tokens.refreshToken }
      })
      const next = {
        accessToken: payload?.accessToken,
        refreshToken: payload?.refreshToken ?? tokens.refreshToken
      }
      if (!next.accessToken) throw new ApiError(500, '刷新响应缺少 accessToken')
      this.setTokens(next)
      return next
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        this.setTokens(null)
        return this.login()
      }
      throw error
    }
  }

  async refresh() {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.doRefresh()
      } catch (error) {
        const retryable = error instanceof ApiError && error.status === 429 && attempt < 3
        if (!retryable) throw error
        await sleep(Math.max(1000, error.retryAfterMs ?? 60_000))
      }
    }
  }

  async accessToken() {
    const tokens = this.getTokens()
    if (tokens?.accessToken) return tokens.accessToken
    const fresh = await this.login()
    return fresh.accessToken
  }

  async authed(method, path, body) {
    const token = await this.accessToken()
    try {
      return await httpJson({ apiBase: this.apiBase, method, path, token, body })
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error
      const refreshed = await this.refresh()
      return httpJson({ apiBase: this.apiBase, method, path, token: refreshed.accessToken, body })
    }
  }

  async getData(path) {
    const payload = await this.authed('GET', path)
    return payload?.data ?? payload
  }

  async postData(path, body) {
    const payload = await this.authed('POST', path, body ?? {})
    return payload?.data ?? payload
  }

  /** 确保账号下有学习者（正常由种子脚本创建；缺了由接口兜底补一个）。 */
  async ensureLearner() {
    const payload = await this.authed('GET', '/auth/students')
    const list = payload?.data
    if (Array.isArray(list) && list.length === 0) {
      await this.authed('POST', '/auth/students', { name: '学生' })
    }
  }

  async bookSession(bookCode, count = 10) {
    return this.getData(
      `/books/${encodeURIComponent(bookCode)}/session?count=${count}&mode=smart&type=reading`
    )
  }

  async practice(wordId, isCorrect, familiar) {
    const body = { wordId, type: 'reading', isCorrect }
    if (typeof familiar === 'boolean') body.familiar = familiar
    return this.postData('/training/practice', body)
  }

  async completeSession(bookCode, wordIds, sessionToken) {
    return this.postData('/training/session/complete', {
      bookCode,
      wordIds,
      sessionTokens: [sessionToken]
    })
  }

  async typingQueue(bookCode, mode, count = 10) {
    return this.getData(
      `/typing/queue?source=smart&mode=${encodeURIComponent(mode)}&count=${count}&bookCode=${encodeURIComponent(bookCode)}`
    )
  }

  async typingAnswer(wordId, mode, isCorrect) {
    return this.postData('/typing/answer', { wordId, mode, isCorrect })
  }

  async typingFlush() {
    return this.postData('/typing/reviews/flush', {})
  }

  async bookProgress(bookCode) {
    return this.getData(`/books/${encodeURIComponent(bookCode)}/progress`)
  }

  async setActiveBook(bookCode) {
    return this.authed('PUT', '/books/preferences', { activeBookCode: bookCode })
  }

  async recordDuration(durationMs) {
    const ms = Math.max(0, Math.min(2 * 60 * 60 * 1000, Math.round(durationMs)))
    return this.postData('/stats/duration', { durationMs: ms })
  }
}
