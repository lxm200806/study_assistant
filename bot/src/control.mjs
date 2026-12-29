/**
 * 后台控制（admin 后台 ↔ 机器人）：远端控制项收敛与心跳快照生成。
 * 全是纯函数，便于单元测试；真正的 HTTP 调用在 api.mjs，调度整合在 main.mjs。
 */
import { bookListOf, dailyPlan } from './plans.mjs'

const CONCURRENCY_MAX = 200
const MAX_PAUSED_ACCOUNTS = 500

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * 收敛后台下发的控制项（非法字段忽略）：
 * { paused, concurrency: number|null, plan: {minMinutes,maxMinutes,capMinutes,longRatio}|null,
 *   pausedAccounts: Set<string> }
 */
export function normalizeRemoteControl(input) {
  const raw = input && typeof input === 'object' ? input : {}
  const concurrency = finite(raw.concurrency)
  let plan = null
  if (raw.plan && typeof raw.plan === 'object') {
    const minMinutes = finite(raw.plan.minMinutes)
    const maxMinutes = finite(raw.plan.maxMinutes)
    const capMinutes = finite(raw.plan.capMinutes)
    const longRatio = finite(raw.plan.longRatio)
    if (
      minMinutes != null &&
      maxMinutes != null &&
      capMinutes != null &&
      longRatio != null &&
      minMinutes >= 1 &&
      maxMinutes >= minMinutes &&
      capMinutes >= maxMinutes &&
      capMinutes <= 1440 &&
      longRatio >= 0 &&
      longRatio <= 1
    ) {
      plan = { minMinutes, maxMinutes, capMinutes, longRatio }
    }
  }
  const pausedAccounts = new Set()
  if (Array.isArray(raw.pausedAccounts)) {
    for (const item of raw.pausedAccounts) {
      if (typeof item !== 'string') continue
      const name = item.trim()
      if (name.length === 0 || name.length > 64) continue
      pausedAccounts.add(name)
      if (pausedAccounts.size >= MAX_PAUSED_ACCOUNTS) break
    }
  }
  return {
    paused: raw.paused === true,
    concurrency:
      concurrency != null &&
      Number.isInteger(concurrency) &&
      concurrency >= 1 &&
      concurrency <= CONCURRENCY_MAX
        ? concurrency
        : null,
    plan,
    pausedAccounts
  }
}

/** 全局暂停或该账号在单号暂停名单里。 */
export function isAccountPaused(control, username) {
  if (!control) return false
  return control.paused === true || (control.pausedAccounts && control.pausedAccounts.has(username))
}

/** 生效并发：后台设置了合法并发就用后台的，否则用本地配置。 */
export function effectiveConcurrency(control, fallback) {
  const value =
    control && Number.isInteger(control.concurrency) && control.concurrency >= 1
      ? control.concurrency
      : fallback
  return Math.max(1, Math.floor(Number(value) || 1))
}

/** dailyPlan 用的配置：后台时长计划覆盖本地配置（未设置时原样返回 config）。 */
export function mergedPlanConfig(config, control) {
  const plan = control && control.plan
  if (!plan) return config
  return {
    ...config,
    minMinutes: plan.minMinutes,
    maxMinutes: plan.maxMinutes,
    capMinutes: plan.capMinutes,
    longRatio: plan.longRatio
  }
}

function bookFor(account) {
  const plan = bookListOf(account.group)
  const index = Math.min(Math.max(0, account.bookIndex || 0), plan.length - 1)
  return plan[index]
}

/**
 * 心跳快照：每个账号今日状态与进度（只读，不改客户端状态/状态文件）。
 * 状态优先级：done > running > paused > waiting；今日计划还没生成的就地按当前计划推算。
 */
export function buildStatusSnapshot({ clients, dateKey, control, config, now = new Date() }) {
  const concurrency = effectiveConcurrency(control, config.concurrency)
  const planConfig = mergedPlanConfig(config, control)
  const memory = { 9: 0, 8: 0, 6: 0 }
  const accounts = []
  let running = 0
  let done = 0
  for (const client of clients) {
    const account = client.account
    const daily =
      (account.daily && account.daily[dateKey]) || dailyPlan(planConfig, client.index, dateKey)
    let status = 'waiting'
    if (daily.done) status = 'done'
    else if (client.running) status = 'running'
    else if (isAccountPaused(control, client.username)) status = 'paused'
    if (status === 'done') done++
    else if (status === 'running') running++
    if (Number.isInteger(client.memoryScore)) {
      memory[client.memoryScore] = (memory[client.memoryScore] ?? 0) + 1
    }
    accounts.push({
      u: client.username,
      group: account.group || '',
      memory: client.memoryScore,
      book: bookFor(account),
      status,
      spentMin: Math.round((daily.spentMs || 0) / 60_000),
      targetMin: Math.round((daily.targetMs || 0) / 60_000),
      startMin: daily.startMinute || 0
    })
  }
  const total = clients.length
  return {
    at: now.toISOString(),
    dateKey,
    tz: config.timezone,
    paused: control ? control.paused === true : false,
    concurrency,
    total,
    running,
    done,
    pending: Math.max(0, total - done - running),
    memory,
    config: {
      concurrency,
      pollMs: config.controlPollMs,
      minMinutes: planConfig.minMinutes,
      maxMinutes: planConfig.maxMinutes,
      capMinutes: planConfig.capMinutes,
      longRatio: planConfig.longRatio,
      startHour: config.startHour,
      endHour: config.endHour
    },
    accounts
  }
}
