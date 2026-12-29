/**
 * 知语学习机器人：200 个测试学生账号，每天在各自的时间窗内像小学生一样学习。
 *
 * - 每个账号按分组书单从第一册往后学：认读 smart 会话 + 拼读 smart 队列交替；
 * - 模拟小白（一年级）水平：新词大概率答错，越练越熟；
 * - 每天 30–60 分钟（一部分 60–120 分钟，封顶 2 小时），开始时间按天错峰；
 * - 学完一本（覆盖率达标）自动换下一本；
 * - 所有进度/记忆状态存本地 JSON（BOT_STATE_FILE，容器里挂卷），重启可续。
 */
import { ApiError, AccountApi, LoginGate, fetchBotControl, postBotStatus, sleep } from './api.mjs'
import {
  buildStatusSnapshot,
  effectiveConcurrency,
  isAccountPaused,
  mergedPlanConfig,
  normalizeRemoteControl
} from './control.mjs'
import { BOOK_PLANS, GROUP_LABELS, bookListOf, dailyPlan, groupForIndex, localParts, usernameOf } from './plans.mjs'
import {
  MEMORY_PROFILES,
  answerDelayMs,
  answerRecognition,
  answerTyping,
  chooseTypingMode,
  memoryScoreForIndex,
  restDelayMs,
  rngFor,
  MEMORY_TIERS
} from './sim.mjs'
import { createStateSaver, loadState } from './state.mjs'
import { loadConfig } from './config.mjs'

function log(...args) {
  console.log(`[bot] ${new Date().toISOString()}`, ...args)
}

function buildContext(config, state) {
  const saver = createStateSaver(config.stateFile, () => state)
  const loginGate = new LoginGate({
    intervalMs: config.loginIntervalMs,
    state,
    onStateChange: () => saver.schedule()
  })
  const clients = []
  for (let index = 1; index <= config.count; index++) {
    const username = usernameOf(config.prefix, index)
    let account = state.accounts[username]
    if (!account) {
      account = {
        index,
        group: groupForIndex(index, config.groups),
        memory: memoryScoreForIndex(index),
        bookIndex: 0,
        words: {},
        daily: {},
        tokens: null
      }
      state.accounts[username] = account
    }
    if (account.index == null) account.index = index
    if (!account.group || !BOOK_PLANS[account.group]) account.group = groupForIndex(index, config.groups)
    if (account.memory !== 9 && account.memory !== 8 && account.memory !== 6) {
      account.memory = memoryScoreForIndex(index)
    }
    if (!account.bookIndex) account.bookIndex = 0
    if (!account.words || typeof account.words !== 'object') account.words = {}
    if (!account.daily || typeof account.daily !== 'object') account.daily = {}
    const api = new AccountApi({
      config,
      username,
      getTokens: () => state.accounts[username].tokens,
      setTokens: tokens => {
        state.accounts[username].tokens = tokens
        saver.schedule()
      },
      loginGate
    })
    clients.push({
      index,
      username,
      account,
      api,
      running: false,
      memoryScore: account.memory,
      profile: MEMORY_PROFILES[account.memory],
      round: 0
    })
  }
  return {
    config,
    state,
    saver,
    loginGate,
    clients,
    running: 0,
    control: normalizeRemoteControl(null),
    controlDisabled: false,
    lastControlWarnAt: 0
  }
}

function currentBook(client) {
  const plan = bookListOf(client.account.group)
  const index = Math.min(Math.max(0, client.account.bookIndex || 0), plan.length - 1)
  return plan[index]
}

function withLearnerRetry(client, fn) {
  return fn().catch(error => {
    if (error instanceof ApiError && error.status === 409) {
      return client.api.ensureLearner().then(fn)
    }
    throw error
  })
}

async function maybeAdvanceBook(client, bookCode, config) {
  const plan = bookListOf(client.account.group)
  const index = Math.min(Math.max(0, client.account.bookIndex || 0), plan.length - 1)
  if (plan[index] !== bookCode) return
  let progress = null
  try {
    progress = await client.api.bookProgress(bookCode)
  } catch {
    return
  }
  const total = Number(progress?.wordCount ?? 0)
  const practiced = Number(progress?.practicedCount ?? 0)
  const rate = Number(progress?.coverageRate ?? 0)
  if (total <= 0) return
  const finished = rate >= config.advanceCoveragePercent || practiced >= total
  if (!finished) return
  if (index + 1 >= plan.length) return
  client.account.bookIndex = index + 1
  const next = plan[index + 1]
  await client.api.setActiveBook(next).catch(() => {})
  log(`${client.username} 学完 ${bookCode}（覆盖 ${rate}%），下一本 ${next}`)
}

/** 认读一轮：smart 会话取词 → 逐题作答（模拟思考时间）→ 交卷 → 报学习时长。 */
async function recognitionRound(client, bookCode, config, rnd) {
  const session = await withLearnerRetry(client, () => client.api.bookSession(bookCode, 10))
  const words = Array.isArray(session?.words) ? session.words : []
  if (words.length === 0) {
    await maybeAdvanceBook(client, bookCode, config)
    return { spentMs: 0, empty: true }
  }
  const roundStart = Date.now()
  const ids = []
  let correct = 0
  for (const word of words) {
    await sleep(Math.round(answerDelayMs(rnd) * config.paceScale))
    const result = answerRecognition(client.account.words, word.id, client.profile, rnd, {
      practiced: word.practiced === true
    })
    if (result.isCorrect) correct++
    await client.api.practice(word.id, result.isCorrect, result.familiar)
    ids.push(word.id)
  }
  if (session?.sessionToken) {
    await client.api
      .completeSession(bookCode, ids, session.sessionToken)
      .catch(error => log(`${client.username} 交卷失败：${error?.message || error}`))
  }
  const spentMs = Math.max(0, Date.now() - roundStart)
  if (spentMs >= 1000) await client.api.recordDuration(spentMs).catch(() => {})
  log(`${client.username} ${bookCode} 认读 ${words.length} 词，对 ${correct} 错 ${words.length - correct}`)
  await maybeAdvanceBook(client, bookCode, config)
  return { spentMs, empty: false }
}

/** 拼读一轮：按掌握度选模式（跟打→闪记/默写/听写）→ smart 队列 → 逐题作答 → 结算 → 报时长。 */
async function typingRound(client, bookCode, config, rnd) {
  const mode = chooseTypingMode(client.account.words, rnd)
  const queue = await withLearnerRetry(client, () => client.api.typingQueue(bookCode, mode, 10))
  const words = Array.isArray(queue?.words) ? queue.words : []
  if (words.length === 0) {
    await maybeAdvanceBook(client, bookCode, config)
    return { spentMs: 0, empty: true }
  }
  const roundStart = Date.now()
  let correct = 0
  for (const word of words) {
    await sleep(Math.round((3000 + rnd() * 6000) * config.paceScale))
    const result = answerTyping(client.account.words, word.id, client.profile, rnd, mode)
    if (result.isCorrect) correct++
    await client.api.typingAnswer(word.id, mode, result.isCorrect)
  }
  await client.api.typingFlush().catch(error => log(`${client.username} 拼读结算失败：${error?.message || error}`))
  const spentMs = Math.max(0, Date.now() - roundStart)
  if (spentMs >= 1000) await client.api.recordDuration(spentMs).catch(() => {})
  log(`${client.username} ${bookCode} 拼读[${mode}] ${words.length} 词，对 ${correct} 错 ${words.length - correct}`)
  await maybeAdvanceBook(client, bookCode, config)
  return { spentMs, empty: false }
}

/** 一个账号当天的学习：认读/拼读交替直到用满当天时间预算。 */
async function runStudySession(client, daily, dateKey, ctx) {
  const { config } = ctx
  const rnd = rngFor(client.index, dateKey)
  let errorStreak = 0
  try {
    await client.api.ensureLearner()
  } catch (error) {
    log(`${client.username} 学习者检查失败：${error?.message || error}`)
  }
  let paused = false
  while (true) {
    if (isAccountPaused(ctx.control, client.username)) {
      paused = true
      break
    }
    const remaining = daily.targetMs - daily.spentMs
    if (remaining <= 20_000) break
    const bookCode = currentBook(client)
    let outcome
    try {
      outcome =
        client.round % 3 === 2
          ? await typingRound(client, bookCode, config, rnd)
          : await recognitionRound(client, bookCode, config, rnd)
      errorStreak = 0
    } catch (error) {
      errorStreak += 1
      log(`${client.username} 本轮失败（${errorStreak}/3）：${error?.message || error}`)
      if (error instanceof ApiError && error.status === 429) {
        await sleep(Math.max(1000, error.retryAfterMs ?? 60_000))
      } else if (errorStreak < 3) {
        await sleep(3000 * errorStreak)
      }
      if (errorStreak >= 3) {
        // 本轮不标记完成，过一会儿重试
        daily.retryAfter = Date.now() + 5 * 60_000
        break
      }
      continue
    }
    client.round += 1
    if (outcome.spentMs > 0) {
      daily.spentMs += outcome.spentMs
      ctx.saver.schedule()
    }
    if (outcome.empty) break
    const left = daily.targetMs - daily.spentMs
    if (left > 20_000) {
      const rest = Math.min(Math.round(restDelayMs(rnd) * config.paceScale), left)
      await sleep(rest)
      if (isAccountPaused(ctx.control, client.username)) {
        paused = true
        break
      }
      daily.spentMs += rest
    }
  }
  if (paused) {
    log(
      `${client.username} 已暂停，待命中（今日已学 ${Math.round(daily.spentMs / 60_000)} 分钟，恢复后继续）`
    )
  } else if (!daily.retryAfter) {
    daily.done = true
    log(
      `${client.username} 今日学习结束：${Math.round(daily.spentMs / 60_000)} 分钟（计划 ${Math.round(daily.targetMs / 60_000)} 分钟）`
    )
  }
  ctx.saver.schedule()
}

function ensureDaily(account, index, dateKey, config) {
  for (const key of Object.keys(account.daily)) {
    if (key !== dateKey) delete account.daily[key]
  }
  if (!account.daily[dateKey]) {
    account.daily[dateKey] = dailyPlan(config, index, dateKey)
  }
  return account.daily[dateKey]
}

function startWorker(client, daily, dateKey, ctx) {
  client.running = true
  ctx.running += 1
  runStudySession(client, daily, dateKey, ctx)
    .catch(error => log(`${client.username} 学习异常：${error?.message || error}`))
    .finally(() => {
      client.running = false
      ctx.running -= 1
      ctx.saver.schedule()
    })
}

function warnControl(ctx, message, error) {
  const nowMs = Date.now()
  if (nowMs - (ctx.lastControlWarnAt || 0) < 60_000) return
  ctx.lastControlWarnAt = nowMs
  log(`${message}：${error?.message || error}`)
}

function disableControl(ctx, reason) {
  if (ctx.controlDisabled) return
  ctx.controlDisabled = true
  log(`后台控制已停用：${reason}（按本地配置继续运行）`)
}

function handleControlError(ctx, error, action) {
  if (error instanceof ApiError && error.status === 401) {
    disableControl(ctx, 'BOT_CONTROL_TOKEN 不正确')
  } else if (
    error instanceof ApiError &&
    error.status === 503 &&
    error.code === 'BOT_CONTROL_DISABLED'
  ) {
    disableControl(ctx, '服务端未配置 BOT_CONTROL_TOKEN')
  } else {
    warnControl(ctx, `${action}失败`, error)
  }
}

async function pollControl(ctx) {
  const { config } = ctx
  try {
    const remote = await fetchBotControl({ apiBase: config.apiBase, token: config.controlToken })
    ctx.control = normalizeRemoteControl(remote)
    return true
  } catch (error) {
    handleControlError(ctx, error, '拉取后台控制')
    return false
  }
}

async function sendStatus(ctx, dateKey) {
  const { config } = ctx
  try {
    const status = buildStatusSnapshot({
      clients: ctx.clients,
      dateKey,
      control: ctx.control,
      config
    })
    await postBotStatus({ apiBase: config.apiBase, token: config.controlToken, status })
  } catch (error) {
    handleControlError(ctx, error, '上报机器人状态')
  }
}

async function runScheduler(ctx) {
  const { config, clients } = ctx
  log(
    `调度开始：${clients.length} 个账号，并发 ${config.concurrency}，时区 ${config.timezone}，` +
      `学习时间窗 ${config.startHour}:00–${config.endHour}:00，记忆力分布 ${memorySummary(clients)}` +
      (config.controlToken ? '（后台控制已启用）' : '（未配置 BOT_CONTROL_TOKEN，按本地配置运行）')
  )
  const windowStart = config.startHour * 60
  const windowEnd = config.endHour * 60
  let nextControlAt = 0
  for (;;) {
    const nowMs = Date.now()
    const { dateKey, minuteOfDay } = localParts(new Date(nowMs), config.timezone)
    if (config.controlToken && !ctx.controlDisabled && nowMs >= nextControlAt) {
      nextControlAt = nowMs + config.controlPollMs
      await pollControl(ctx)
      if (!ctx.controlDisabled) await sendStatus(ctx, dateKey)
    }
    const control = ctx.control
    const concurrency = effectiveConcurrency(control, config.concurrency)
    const planConfig = mergedPlanConfig(config, control)
    if (!control.paused && minuteOfDay >= windowStart && minuteOfDay < windowEnd) {
      for (const client of clients) {
        if (client.running) continue
        if (isAccountPaused(control, client.username)) continue
        if (ctx.running >= concurrency) break
        const daily = ensureDaily(client.account, client.index, dateKey, planConfig)
        if (daily.done) continue
        if (daily.retryAfter && Date.now() < daily.retryAfter) continue
        if (minuteOfDay < daily.startMinute) continue
        startWorker(client, daily, dateKey, ctx)
      }
    }
    await sleep(config.tickMs)
  }
}

async function runOnce(ctx) {
  const { config, clients } = ctx
  log(`冒烟模式：前 ${config.onceAccounts} 个账号，各 ${config.onceRounds} 轮`)
  for (const client of clients.slice(0, config.onceAccounts)) {
    const rnd = rngFor(client.index, 'once')
    try {
      await client.api.ensureLearner()
      for (let round = 0; round < config.onceRounds; round++) {
        const bookCode = currentBook(client)
        const outcome =
          round % 2 === 0
            ? await recognitionRound(client, bookCode, config, rnd)
            : await typingRound(client, bookCode, config, rnd)
        log(`${client.username} 冒烟第 ${round + 1} 轮：${outcome.empty ? '无词可练' : '完成'}`)
      }
      const bookCode = currentBook(client)
      const progress = await client.api.bookProgress(bookCode).catch(() => null)
      if (progress) {
        log(
          `${client.username} ${bookCode} 覆盖 ${progress.coverageRate}%（${progress.practicedCount}/${progress.wordCount}），` +
            `累计练过 ${Object.keys(client.account.words).length} 词`
        )
      }
    } catch (error) {
      log(
        `${client.username} 冒烟失败：${error instanceof ApiError && error.status ? `HTTP ${error.status} ` : ''}${error?.message || error}`
      )
    }
  }
  await ctx.saver.flush()
}

function memorySummary(clients) {
  const counts = {}
  for (const client of clients) {
    counts[client.memoryScore] = (counts[client.memoryScore] ?? 0) + 1
  }
  return MEMORY_TIERS.map(score => `${score}分:${counts[score] ?? 0}`).join(' / ')
}

function runDry(ctx) {
  const { config, clients } = ctx
  const { dateKey } = localParts(new Date(), config.timezone)
  log(`计划预览（${dateKey}，只打印前 20 个账号；记忆力分布 ${memorySummary(clients)}）：`)
  for (const client of clients.slice(0, 20)) {
    const plan = dailyPlan(config, client.index, dateKey)
    const bookCode = currentBook(client)
    const startHour = Math.floor(plan.startMinute / 60)
    const startMin = plan.startMinute % 60
    log(
      `${client.username} 组=${GROUP_LABELS[client.account.group] || client.account.group}` +
        ` 记忆力=${client.memoryScore}分 书=${bookCode}` +
        ` 开始=${String(startHour).padStart(2, '0')}:${String(startMin).padStart(2, '0')}` +
        ` 目标=${Math.round(plan.targetMs / 60_000)} 分钟`
    )
  }
}

export async function main() {
  const config = loadConfig()
  const state = await loadState(config.stateFile)
  const ctx = buildContext(config, state)
  if (config.dryRun) {
    runDry(ctx)
    return
  }
  if (config.once) {
    await runOnce(ctx)
    return
  }
  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    log('收到退出信号，保存状态…')
    void ctx.saver.flush().finally(() => process.exit(0))
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
  await runScheduler(ctx)
}
