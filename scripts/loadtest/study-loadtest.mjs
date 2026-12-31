#!/usr/bin/env node
/**
 * 学员端「同时学习」压测脚本（零依赖，Node 20+，从压测机打 API）。
 *
 * 模拟真实学员流程：登录一次 → 循环【认读：取智能会话 → 逐题提交 practice（2.5–5 秒思考间隔）→ 交卷】，
 * 每 3 轮穿插一次【拼读：smart 队列 → 逐题 answer → flush】，轮间休息 2–5 秒；新词额度用完后自动带
 * extraNew=1 继续学新词（同页面「继续学新词」）。按档位阶梯增加同时在学的账号数，输出每档吞吐、错误率、
 * 各接口延迟分位，并可选通过 SSH 采样被测服务器的 docker stats 与 loadavg。
 *
 * 用法：
 *   node scripts/loadtest/study-loadtest.mjs --api https://app.muxizhiyu.cn/api \
 *     --prefix stress --password 'Stress@2026' --count 400 \
 *     --stages 50,100,200,400 --stage-seconds 60 --stage-gap 5 \
 *     --books pep-g3a-2024,pep-g4a-2025,jt-g3a-2024,pu-1,xsw-1,kew1200 \
 *     --ssh zhiyu@tx.muxizhiyu.cn --ssh-key ~/.ssh/id_ed25519-zhiyu
 * 可选 --metrics-url http://127.0.0.1:3004/metrics 记录每档事务差值（令牌放 LOADTEST_METRICS_TOKEN）。
 *
 * 账号需先用种子脚本准备（同一前缀、统一密码，premium）：
 *   node dist/cli/seed-test-accounts.js --prefix stress --count 400 --password 'Stress@2026'
 */
import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { studyThroughput, transactionDelta } from './throughput.mjs'

const sleep = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)))

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) {
      args[key] = true
    } else {
      args[key] = next
      i++
    }
  }
  return args
}

function numberArg(value, fallback) {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

function parseConfig() {
  const args = parseArgs(process.argv.slice(2))
  const stages = String(args.stages ?? '50,100')
    .split(',')
    .map(item => Math.max(1, Math.floor(Number(item.trim()) || 0)))
    .filter(value => value > 0)
  if (stages.length === 0) throw new Error('--stages 需要逗号分隔的并发数，如 50,100,200')
  const password = args.password != null && args.password !== true ? String(args.password) : ''
  if (password.length === 0) throw new Error('缺少 --password（压测账号密码）')
  return {
    api: String(args.api ?? process.env.LOADTEST_API_BASE ?? 'http://127.0.0.1:3005/api').replace(/\/+$/, ''),
    prefix: String(args.prefix ?? 'stress').trim() || 'stress',
    start: Math.max(1, Math.floor(numberArg(args.start, 1))),
    count: Math.max(Math.max(...stages), Math.floor(numberArg(args.count, Math.max(...stages)))),
    password,
    stages,
    stageSeconds: Math.max(5, numberArg(args['stage-seconds'], 60)),
    stageGap: Math.max(0, numberArg(args['stage-gap'], 5)),
    books: String(args.books ?? '')
      .split(',')
      .map(code => code.trim())
      .filter(Boolean),
    thinkScale: Math.max(0, numberArg(args['think-scale'], 1)),
    restScale: Math.max(0, numberArg(args['rest-scale'], 1)),
    loginConcurrency: Math.max(1, Math.floor(numberArg(args['login-concurrency'], 4))),
    metricsUrl: typeof args['metrics-url'] === 'string' ? args['metrics-url'] : '',
    ssh: typeof args.ssh === 'string' && args.ssh.length > 0 ? args.ssh : '',
    sshKey:
      typeof args['ssh-key'] === 'string' && args['ssh-key'].length > 0 ? args['ssh-key'] : '',
    sampleMs: Math.max(1000, Math.floor(numberArg(args['sample-ms'], 5000))),
    report: typeof args.report === 'string' ? args.report : 'logs/loadtest-report.json'
  }
}

function randInt(min, max) {
  return Math.floor(min + Math.random() * (max - min + 1))
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[index]
}

class Stats {
  constructor() {
    this.reset()
  }

  reset() {
    this.endpoints = new Map()
    this.total = 0
    this.errors = 0
    this.startedAt = performance.now()
  }

  record(key, ms, status, code) {
    let entry = this.endpoints.get(key)
    if (!entry) {
      entry = { n: 0, err: 0, lat: [], codes: new Map() }
      this.endpoints.set(key, entry)
    }
    entry.n++
    entry.lat.push(ms)
    this.total++
    if (status < 200 || status >= 300) {
      entry.err++
      this.errors++
    }
    const codeKey = status === 0 ? code || 'network' : `${status}${code ? `:${code}` : ''}`
    entry.codes.set(codeKey, (entry.codes.get(codeKey) ?? 0) + 1)
  }

  summary() {
    const seconds = Math.max(0.001, (performance.now() - this.startedAt) / 1000)
    const endpoints = {}
    for (const [key, entry] of this.endpoints) {
      const sorted = [...entry.lat].sort((a, b) => a - b)
      const sum = sorted.reduce((acc, value) => acc + value, 0)
      endpoints[key] = {
        n: entry.n,
        err: entry.err,
        avg: sum / sorted.length,
        p50: percentile(sorted, 50),
        p95: percentile(sorted, 95),
        p99: percentile(sorted, 99),
        max: sorted[sorted.length - 1],
        codes: Object.fromEntries(entry.codes)
      }
    }
    return {
      seconds,
      requests: this.total,
      rps: this.total / seconds,
      errors: this.errors,
      errorRate: this.total > 0 ? this.errors / this.total : 0,
      endpoints
    }
  }
}

async function httpCall(apiBase, method, path, { token, body, timeoutMs = 30_000 } = {}) {
  const started = performance.now()
  try {
    const response = await fetch(`${apiBase}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs)
    })
    const text = await response.text()
    let payload = null
    try {
      payload = text ? JSON.parse(text) : null
    } catch {
      payload = null
    }
    const ms = performance.now() - started
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        ms,
        payload,
        code: String(payload?.code || payload?.error || ''),
        retryAfter: Number(response.headers.get('retry-after')) || undefined
      }
    }
    return { ok: true, status: response.status, ms, payload, code: '', retryAfter: undefined }
  } catch (error) {
    const ms = performance.now() - started
    return {
      ok: false,
      status: 0,
      ms,
      payload: null,
      code: error?.name === 'TimeoutError' ? 'timeout' : 'network',
      retryAfter: undefined
    }
  }
}

function endpointKey(method, path) {
  const clean = path.split('?')[0]
  if (clean.startsWith('/books/') && clean.endsWith('/session')) return `${method} /books/:code/session`
  if (clean.startsWith('/books/') && clean.endsWith('/progress')) return `${method} /books/:code/progress`
  return `${method} ${clean}`
}

async function fetchBooks(config) {
  const res = await httpCall(config.api, 'GET', '/books')
  if (!res.ok || !Array.isArray(res.payload?.data)) {
    throw new Error(`读取词书列表失败（${res.status} ${res.code}）`)
  }
  const available = res.payload.data.map(book => book.code).filter(Boolean)
  if (config.books.length === 0) return available.slice(0, 6)
  const picked = config.books.filter(code => available.includes(code))
  const missing = config.books.filter(code => !available.includes(code))
  if (missing.length > 0) console.warn(`[warn] 不存在的词书已忽略：${missing.join(', ')}`)
  if (picked.length === 0) throw new Error(`--books 没有一个是线上词书；可用示例：${available.slice(0, 8).join(', ')}`)
  return picked
}

async function loginAll(vus, ctx) {
  const stats = ctx.authStats
  stats.reset()
  let cursor = 0
  let failed = 0
  async function worker() {
    while (cursor < vus.length) {
      const vu = vus[cursor++]
      const res = await httpCall(ctx.config.api, 'POST', '/auth/login', {
        body: { username: vu.username, password: ctx.config.password }
      })
      stats.record('POST /auth/login', res.ms, res.status, res.code)
      if (res.ok && res.payload?.accessToken) {
        vu.tokens = {
          accessToken: res.payload.accessToken,
          refreshToken: res.payload.refreshToken
        }
      } else {
        failed++
        console.error(`[login] ${vu.username} 失败：${res.status} ${res.code}`)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(ctx.config.loginConcurrency, vus.length) }, worker))
  return { failed, summary: stats.summary() }
}

async function relogin(vu, ctx) {
  const res = await httpCall(ctx.config.api, 'POST', '/auth/login', {
    body: { username: vu.username, password: ctx.config.password }
  })
  ctx.authStats.record('POST /auth/login', res.ms, res.status, res.code)
  if (res.ok && res.payload?.accessToken) {
    vu.tokens = { accessToken: res.payload.accessToken, refreshToken: res.payload.refreshToken }
    return true
  }
  return false
}

async function refreshTokens(vu, ctx) {
  if (!vu.tokens?.refreshToken) return relogin(vu, ctx)
  const res = await httpCall(ctx.config.api, 'POST', '/auth/refresh', {
    body: { refreshToken: vu.tokens.refreshToken },
    timeoutMs: 15_000
  })
  ctx.authStats.record('POST /auth/refresh', res.ms, res.status, res.code)
  if (res.ok && res.payload?.accessToken) {
    vu.tokens = {
      accessToken: res.payload.accessToken,
      refreshToken: res.payload.refreshToken ?? vu.tokens.refreshToken
    }
    return true
  }
  if (res.status === 429 && res.retryAfter) await sleep(Math.min(15_000, res.retryAfter * 1000))
  return relogin(vu, ctx)
}

async function vuRequest(vu, ctx, method, path, body) {
  const key = endpointKey(method, path)
  let res = await httpCall(ctx.config.api, method, path, { token: vu.tokens?.accessToken, body })
  if (res.status === 401) {
    const ok = await refreshTokens(vu, ctx)
    if (ok) {
      res = await httpCall(ctx.config.api, method, path, { token: vu.tokens.accessToken, body })
    }
  }
  ctx.stats.record(key, res.ms, res.status, res.code)
  return res
}

async function waitActive(vu, ctx) {
  while (!ctx.stopping && vu.index > ctx.activeCount) await sleep(150)
  return !ctx.stopping && vu.index <= ctx.activeCount
}

async function sleepInterruptible(ms, ctx, vu) {
  const until = performance.now() + ms
  while (performance.now() < until) {
    if (ctx.stopping) return
    if (vu.index > ctx.activeCount) return
    await sleep(Math.min(250, Math.max(0, until - performance.now())))
  }
}

async function vuRequestSafe(vu, ctx, method, path, body) {
  const request = vuRequest(vu, ctx, method, path, body)
  ctx.inFlight.add(request)
  try {
    return await request
  } finally {
    ctx.inFlight.delete(request)
  }
}

async function recognitionRound(vu, ctx) {
  const code = encodeURIComponent(vu.bookCode)
  if (!(await waitActive(vu, ctx))) return
  let res = await vuRequestSafe(
    vu,
    ctx,
    'GET',
    `/books/${code}/session?count=10&mode=smart&type=reading`
  )
  let session = res.ok ? res.payload?.data : null
  if (!session || !Array.isArray(session.words) || session.words.length === 0) {
    // 当日新词额度用完：像页面「继续学新词」一样带 extraNew=1 再要一组
    if (!(await waitActive(vu, ctx))) return
    res = await vuRequestSafe(
      vu,
      ctx,
      'GET',
      `/books/${code}/session?count=10&mode=smart&type=reading&extraNew=1`
    )
    session = res.ok ? res.payload?.data : null
  }
  const words = session && Array.isArray(session.words) ? session.words : []
  if (words.length === 0) {
    await sleepInterruptible(3000, ctx, vu)
    return
  }
  const ids = []
  for (const word of words) {
    if (!(await waitActive(vu, ctx))) return
    await sleepInterruptible(randInt(2500, 5000) * ctx.config.thinkScale, ctx, vu)
    if (vu.index > ctx.activeCount || ctx.stopping) return
    const answer = await vuRequestSafe(vu, ctx, 'POST', '/training/practice', {
      wordId: word.id,
      type: 'reading',
      isCorrect: Math.random() < 0.85,
      familiar: Math.random() < 0.6
    })
    if (answer.ok) ids.push(word.id)
  }
  if (ids.length && session.sessionToken && (await waitActive(vu, ctx))) {
    await vuRequestSafe(vu, ctx, 'POST', '/training/session/complete', {
      bookCode: vu.bookCode,
      wordIds: ids,
      sessionTokens: [session.sessionToken]
    })
  }
}

async function typingRound(vu, ctx) {
  const code = encodeURIComponent(vu.bookCode)
  const mode = 'follow'
  if (!(await waitActive(vu, ctx))) return
  const res = await vuRequestSafe(
    vu,
    ctx,
    'GET',
    `/typing/queue?source=smart&mode=${mode}&count=10&bookCode=${code}`
  )
  const words = res.ok && Array.isArray(res.payload?.data?.words) ? res.payload.data.words : []
  if (words.length === 0) {
    await sleepInterruptible(2000, ctx, vu)
    return
  }
  for (const word of words) {
    if (!(await waitActive(vu, ctx))) return
    await sleepInterruptible(randInt(2500, 5000) * ctx.config.thinkScale, ctx, vu)
    if (vu.index > ctx.activeCount || ctx.stopping) return
    await vuRequestSafe(vu, ctx, 'POST', '/typing/answer', {
      wordId: word.id,
      mode,
      isCorrect: Math.random() < 0.85
    })
  }
  if (await waitActive(vu, ctx)) {
    await vuRequestSafe(vu, ctx, 'POST', '/typing/reviews/flush', {})
  }
}

async function vuLoop(vu, ctx) {
  let round = 0
  while (!ctx.stopping) {
    if (!(await waitActive(vu, ctx))) break
    if (vu.tokens == null) {
      await sleep(1000)
      continue
    }
    try {
      if (round % 3 === 2) await typingRound(vu, ctx)
      else await recognitionRound(vu, ctx)
    } catch (error) {
      console.error(`[vu ${vu.index}] 异常：${error?.message || error}`)
      await sleep(1000)
    }
    round++
    if (ctx.stopping) break
    await sleepInterruptible(randInt(2000, 5000) * ctx.config.restScale, ctx, vu)
  }
}

function createSampler(ctx) {
  const { ssh, sshKey, sampleMs } = ctx.config
  const samples = []
  if (!ssh) return { samples, sampleOnce() {}, stop() {} }
  const remote =
    "cat /proc/loadavg; echo ---; docker stats --no-stream --format '{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}|{{.MemPerc}}'"
  const args = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', '-o', 'StrictHostKeyChecking=accept-new']
  if (sshKey) args.push('-i', sshKey)
  args.push(ssh, remote)
  let busy = false
  let stopped = false
  const sampleOnce = () => {
    if (busy || stopped || ctx.stageIndex < 0) return
    const stage = ctx.stageIndex
    busy = true
    execFile('ssh', args, { timeout: 10_000, windowsHide: true }, (error, stdout) => {
      busy = false
      if (error || !stdout) return
      const [loadPart, rest = ''] = String(stdout).split('---')
      const load1 = Number(String(loadPart).trim().split(/\s+/)[0]) || 0
      const containers = {}
      for (const line of rest.split(/\r?\n/)) {
        const parts = line.trim().split('|')
        if (parts.length < 4 || !parts[0]) continue
        containers[parts[0]] = {
          cpu: Number(parts[1].replace('%', '')) || 0,
          mem: parts[2],
          memPct: Number(parts[3].replace('%', '')) || 0
        }
      }
      samples.push({ at: Date.now(), stage, load1, containers })
    })
  }
  const timer = setInterval(sampleOnce, sampleMs)
  return {
    samples,
    sampleOnce,
    stop() {
      stopped = true
      clearInterval(timer)
    }
  }
}

function summarizeServer(samples, stageIndex) {
  const items = samples.filter(sample => sample.stage === stageIndex)
  if (items.length === 0) return null
  const summarize = values => {
    if (values.length === 0) return null
    const avg = values.reduce((acc, value) => acc + value, 0) / values.length
    return { avg, max: Math.max(...values) }
  }
  const pick = fragment => {
    const names = new Set()
    for (const sample of items) {
      for (const name of Object.keys(sample.containers)) {
        if (name.includes(fragment)) names.add(name)
      }
    }
    return [...names].sort()
  }
  const containers = {}
  for (const name of [...pick('api'), ...pick('-db'), ...pick('-bot')]) {
    if (containers[name]) continue
    const cpu = items.filter(s => s.containers[name]).map(s => s.containers[name].cpu)
    const memPct = items.filter(s => s.containers[name]).map(s => s.containers[name].memPct)
    const mem = items.filter(s => s.containers[name]).map(s => s.containers[name].mem)
    containers[name] = {
      cpu: summarize(cpu),
      memPct: summarize(memPct),
      memLast: mem[mem.length - 1] ?? ''
    }
  }
  return {
    samples: items.length,
    load1: summarize(items.map(s => s.load1)),
    containers
  }
}

function fmtMs(value) {
  return value >= 100 ? `${value.toFixed(0)}ms` : `${value.toFixed(1)}ms`
}

function printStageSummary(label, summary, server) {
  console.log(`\n==== ${label} ====`)
  console.log(
    `请求 ${summary.requests}，吞吐 ${summary.rps.toFixed(1)} req/s，错误 ${summary.errors}（${(summary.errorRate * 100).toFixed(2)}%），持续 ${summary.seconds.toFixed(0)}s`
  )
  const cost = summary.apiDbCpuMsPerAnswer
  console.log(`成功答题 ${summary.answers}，${summary.answersPerSecond.toFixed(2)} 题/秒` +
    (cost == null ? '' : `，API + DB 约 ${cost.toFixed(2)} CPU ms/题`))
  const keys = Object.keys(summary.endpoints)
  const width = Math.max(30, ...keys.map(key => key.length))
  console.log(
    `${'接口'.padEnd(width)}${'n'.padStart(7)}${'错'.padStart(5)}${'avg'.padStart(8)}${'p50'.padStart(8)}${'p95'.padStart(8)}${'p99'.padStart(8)}${'max'.padStart(8)}  codes`
  )
  for (const key of keys) {
    const e = summary.endpoints[key]
    const codes = Object.entries(e.codes)
      .map(([code, count]) => `${code}×${count}`)
      .join(' ')
    console.log(
      `${key.padEnd(width)}${String(e.n).padStart(7)}${String(e.err).padStart(5)}${fmtMs(e.avg).padStart(8)}${fmtMs(e.p50).padStart(8)}${fmtMs(e.p95).padStart(8)}${fmtMs(e.p99).padStart(8)}${fmtMs(e.max).padStart(8)}  ${codes}`
    )
  }
  const tx = summary.transactions
  if (tx) {
    const ms = value => (value == null ? '-' : fmtMs(value))
    for (const [op, t] of Object.entries(tx.operations)) {
      console.log(`事务 ${op}：请求 ${t.requests} 重试 ${t.retries} 最终失败 ${t.failed}，排队 ${ms(t.admissionMs)} 进入 ${ms(t.enterMs)} 执行 ${ms(t.workMs)}`)
    }
    for (const [path, f] of Object.entries(tx.fetches)) console.log(`取词日行 ${path}：${f.count} 次，平均 ${ms(f.avgMs)}`)
    console.log(
      `API CPU ${tx.apiCpuSeconds.toFixed(1)}s，档末待补偿学生 ${tx.queuedLearners ?? '-'}` +
        (tx.eventLoopDelayP95Ms == null ? '' : `，Node 事件循环延迟 P95 ${ms(tx.eventLoopDelayP95Ms)}`)
    )
  }
  if (server) {
    const parts = []
    for (const [name, data] of Object.entries(server.containers)) {
      const short = name.replace(/^prod-zhiyu-/, '')
      if (!data.cpu) continue
      parts.push(
        `${short} cpu avg ${data.cpu.avg.toFixed(0)}% max ${data.cpu.max.toFixed(0)}% mem ${data.memLast}`
      )
    }
    if (server.load1) {
      parts.push(`load1 avg ${server.load1.avg.toFixed(2)} max ${server.load1.max.toFixed(2)}`)
    }
    console.log(`服务器（采样 ${server.samples} 次）：${parts.join(' · ')}`)
  }
}

async function scrapeMetrics(url) {
  if (!url) return null
  const target = new URL(url)
  if (target.protocol !== 'https:' && !(target.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname))) {
    throw new Error('--metrics-url 仅允许 HTTPS 或本机回环地址')
  }
  const token = process.env.LOADTEST_METRICS_TOKEN
  const response = await fetch(target, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    redirect: 'error',
    signal: AbortSignal.timeout(5000)
  })
  if (!response.ok) throw new Error(`读取 /metrics 失败：HTTP ${response.status}`)
  return response.text()
}

async function main() {
  const config = parseConfig()
  console.log(
    `压测目标 ${config.api}：账号 ${config.prefix}${String(config.start).padStart(3, '0')} 起 ${config.count} 个，档位 ${config.stages.join(' → ')}（每档 ${config.stageSeconds}s，间隔 ${config.stageGap}s）`
  )
  const books = await fetchBooks(config)
  console.log(`词书：${books.join(', ')}`)
  const vus = Array.from({ length: config.count }, (_, offset) => {
    const index = offset + 1
    return {
      index,
      username: `${config.prefix}${String(config.start + offset).padStart(3, '0')}`,
      tokens: null,
      bookCode: books[offset % books.length]
    }
  })

  const ctx = {
    config,
    activeCount: 0,
    stopping: false,
    stageIndex: -1,
    inFlight: new Set(),
    stats: new Stats(),
    authStats: new Stats(),
    samples: []
  }

  const loginStarted = performance.now()
  const login = await loginAll(vus, ctx)
  console.log(
    `登录 ${vus.length - login.failed}/${vus.length} 个账号，用时 ${((performance.now() - loginStarted) / 1000).toFixed(1)}s：` +
      Object.entries(login.summary.endpoints)
        .map(([key, e]) => `${key} p50 ${fmtMs(e.p50)} p95 ${fmtMs(e.p95)} 错误 ${e.err}`)
        .join('；')
  )
  if (login.failed > 0) {
    throw new Error(`有 ${login.failed} 个账号登录失败，先检查账号密码（种子脚本 --prefix/--password）`)
  }

  const sampler = createSampler(ctx)
  ctx.samples = sampler.samples
  const loops = vus.map(vu => vuLoop(vu, ctx))
  const report = {
    startedAt: new Date().toISOString(),
    api: config.api,
    accounts: vus.length,
    login: login.summary,
    stages: []
  }

  try {
    for (let i = 0; i < config.stages.length; i++) {
      const before = await scrapeMetrics(config.metricsUrl).catch(error => {
        if (i === 0) throw error
        console.warn(`[warn] ${error.message}`)
        return null
      })
      ctx.stageIndex = i
      ctx.activeCount = config.stages[i]
      ctx.stats.reset()
      sampler.sampleOnce()
      console.log(`\n▶ 档位 ${i + 1}/${config.stages.length}：${config.stages[i]} 个学员同时在学，${config.stageSeconds}s…`)
      await sleep(config.stageSeconds * 1000)
      // 截止时停止派发，已发出的请求仍归本档；耗时包括排空，避免尾部慢请求被漏报。
      ctx.activeCount = 0
      await Promise.allSettled(ctx.inFlight)
      const summary = ctx.stats.summary()
      ctx.stageIndex = -1
      if (config.metricsUrl) {
        // 采集失败不能丢掉整份压测报告。
        const after = await scrapeMetrics(config.metricsUrl).catch(error => { console.warn(`[warn] ${error.message}`); return null })
        summary.transactions = transactionDelta(before, after)
        if (!summary.transactions) console.warn('[warn] 进程重启或缺少启动时间指标，本档无事务差值')
      }
      // 等最后一次采样落入本档
      if (config.ssh) await sleep(Math.min(1200, config.sampleMs))
      const server = summarizeServer(sampler.samples, i)
      Object.assign(summary, studyThroughput(summary, server))
      printStageSummary(`${config.stages[i]} 个学员同时在学`, summary, server)
      report.stages.push({ vus: config.stages[i], seconds: config.stageSeconds, ...summary, server })
      if (i < config.stages.length - 1 && config.stageGap > 0) {
        console.log(`（停 ${config.stageGap}s 后再升档）`)
        await sleep(config.stageGap * 1000)
      }
    }
  } finally {
    ctx.stopping = true
    sampler.stop()
    await Promise.allSettled(loops)
  }

  if (config.report) {
    await mkdir(dirname(config.report), { recursive: true }).catch(() => {})
    await writeFile(config.report, JSON.stringify(report, null, 2), 'utf8')
    console.log(`\n报告已写入 ${config.report}`)
  }
}

main().catch(error => {
  console.error(error?.message || error)
  process.exitCode = 1
})
