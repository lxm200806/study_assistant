import { randomUUID } from 'node:crypto'
import prisma from '../prisma/client'
import { todayKey } from '../utils/date-key'
import { log } from '../utils/logger'
import { applyPenalty, planDailyGrant } from './zhidou-logic'
import { getClassDailyZhidou } from './settings.service'
import { kvGet, kvIncr } from './kv.service'

const MEMBER_PLANS = ['english_core_month', 'english_core_year', 'english_core_5y']
const ZHIDOU_FLUSH_INTERVAL_MS = Math.max(
  1000,
  Number(process.env.ZHIDOU_FLUSH_INTERVAL_MS ?? 15_000) || 15_000
)
const PENDING_FLUSH_MAX_ROUNDS = 3

export interface AccountRuntimeState {
  accountId: string
  isAdmin: boolean
  plan: string
  planExpiresAt: Date | null
  subscriptionMemberUntil: Date | null
  classVipUntil: Date | null
  inClass: boolean
  isGuest: boolean
  zhidou: number
  zhidouGrantedOn: string
}

export interface PendingZhidouEvent {
  id: string
  accountId: string
  learnerId: string | null
  wordId: string
  kind: 'recognition' | 'spelling'
  delta: number
  balanceAfter: number
  day: string
  at: Date
}

export interface RuntimeStatus {
  accountId: string
  learnerId: string | null
  state: AccountRuntimeState
  member: boolean
  balance: number
  canPlay: boolean
}

const states = new Map<string, AccountRuntimeState>()
const learnerAccounts = new Map<string, string | null>()
const loadPromises = new Map<string, Promise<AccountRuntimeState | null>>()
const generations = new Map<string, number>()
const pendingByAccount = new Map<string, PendingZhidouEvent[]>()
const flushChains = new Map<string, Promise<boolean>>()
const spellingByLearner = new Map<string, { day: string; words: Set<string> }>()

// 多进程（api / admin-api）之间用全局版本号通知缓存失效：任何进程改了账号状态就 +1，
// 其他进程每秒最多读一次 Redis 版本号，发现变化后清空本进程缓存并先落库 pending。
const RUNTIME_VERSION_KEY = 'account_runtime:invalidate_version'
const VERSION_CHECK_INTERVAL_MS = 1_000
let runtimeEpoch = 0
let lastSeenVersion: number | null = null
let versionCheckedAt = 0
let versionCheckPromise: Promise<void> | null = null

function clearLocalRuntimeCaches(): void {
  runtimeEpoch += 1
  states.clear()
  learnerAccounts.clear()
  loadPromises.clear()
  generations.clear()
  spellingByLearner.clear()
}

async function syncRuntimeVersion(): Promise<void> {
  if (process.env.NODE_ENV === 'test') return
  const nowMs = Date.now()
  if (nowMs - versionCheckedAt < VERSION_CHECK_INTERVAL_MS) return
  versionCheckedAt = nowMs
  if (versionCheckPromise) return versionCheckPromise
  versionCheckPromise = (async () => {
    try {
      const raw = await kvGet<number | string | null>(RUNTIME_VERSION_KEY)
      const version = Number(raw ?? 0)
      if (lastSeenVersion == null) {
        lastSeenVersion = version
        return
      }
      if (version === lastSeenVersion) return
      lastSeenVersion = version
      // 先把本进程尚未落库的扣豆按数据库当前余额写掉，再丢弃旧缓存。
      await flushAllPendingZhidou().catch(() => {})
      clearLocalRuntimeCaches()
    } finally {
      versionCheckPromise = null
    }
  })()
  return versionCheckPromise
}

function broadcastRuntimeInvalidation(): void {
  if (process.env.NODE_ENV === 'test') return
  void kvIncr(RUNTIME_VERSION_KEY)
    .then(version => {
      lastSeenVersion = version
    })
    .catch(() => {})
}

/** 测试用：清空全部进程内状态。 */
export function resetAccountRuntimeState(): void {
  runtimeEpoch += 1
  states.clear()
  learnerAccounts.clear()
  loadPromises.clear()
  generations.clear()
  pendingByAccount.clear()
  flushChains.clear()
  spellingByLearner.clear()
  lastSeenVersion = null
  versionCheckedAt = 0
  versionCheckPromise = null
}

export function isRuntimeMember(state: AccountRuntimeState, now: Date): boolean {
  if (state.isAdmin) return true
  if (state.plan !== 'free' && (state.planExpiresAt == null || state.planExpiresAt > now)) {
    return true
  }
  if (state.classVipUntil != null && state.classVipUntil > now) return true
  if (state.subscriptionMemberUntil != null && state.subscriptionMemberUntil > now) return true
  return false
}

/** 学员 id → 所属账号 id（结果缓存，账号合并时需清理）。 */
export async function resolveAccount(
  userOrLearnerId: string
): Promise<{ accountId: string; learnerId: string | null }> {
  await syncRuntimeVersion()
  const cached = learnerAccounts.get(userOrLearnerId)
  if (cached !== undefined) {
    return cached === null
      ? { accountId: userOrLearnerId, learnerId: null }
      : { accountId: cached, learnerId: userOrLearnerId }
  }
  if (states.has(userOrLearnerId)) {
    learnerAccounts.set(userOrLearnerId, null)
    return { accountId: userOrLearnerId, learnerId: null }
  }
  const learner = await prisma.learner.findUnique({
    where: { id: userOrLearnerId },
    select: { accountId: true }
  })
  if (learner) {
    learnerAccounts.set(userOrLearnerId, learner.accountId)
    return { accountId: learner.accountId, learnerId: userOrLearnerId }
  }
  learnerAccounts.set(userOrLearnerId, null)
  return { accountId: userOrLearnerId, learnerId: null }
}

function dailyGrantDue(state: AccountRuntimeState, today: string): boolean {
  if (state.inClass) return state.zhidouGrantedOn !== today
  if (state.isGuest) return state.zhidouGrantedOn.length === 0
  return state.zhidouGrantedOn !== today
}

async function maybeGrantDailyZhidou(state: AccountRuntimeState, now: Date): Promise<void> {
  if (isRuntimeMember(state, now)) return
  const today = todayKey(now)
  if (!dailyGrantDue(state, today)) return

  // 补豆前先把未落库的扣豆写掉，保证补发基于最新余额且流水顺序正确；
  // 落库失败就跳过本次补豆，等下一次请求再重试，避免补豆后的余额被延迟落库覆盖。
  if ((pendingByAccount.get(state.accountId)?.length ?? 0) > 0) {
    const flushed = await flushZhidouForAccount(state.accountId)
    if (!flushed || (pendingByAccount.get(state.accountId)?.length ?? 0) > 0) return
  }
  const member = isRuntimeMember(state, now)
  if (member || !dailyGrantDue(state, today)) return

  const classDailyZhidou = state.inClass ? await getClassDailyZhidou() : 0
  const plan = planDailyGrant({
    balance: state.zhidou,
    grantedOn: state.zhidouGrantedOn,
    today,
    isGuest: state.isGuest,
    isMember: false,
    inClass: state.inClass,
    classDailyZhidou
  })
  if (!plan.granted) return

  const delta = plan.balance - state.zhidou
  const previous = { zhidou: state.zhidou, zhidouGrantedOn: state.zhidouGrantedOn }
  // 先改内存，避免并发请求重复发豆；写库失败再回滚。
  state.zhidou = plan.balance
  state.zhidouGrantedOn = plan.grantedOn
  const note = plan.classBonus > 0 ? `班级加成 +${plan.classBonus}` : ''
  try {
    await prisma.$transaction([
      prisma.user.update({
        where: { id: state.accountId },
        data: { zhidou: plan.balance, zhidouGrantedOn: plan.grantedOn }
      }),
      prisma.zhiDouLedger.create({
        data: {
          accountId: state.accountId,
          delta,
          balanceAfter: plan.balance,
          reason: 'daily',
          note,
          wordLabel: ''
        }
      })
    ])
  } catch (error) {
    state.zhidou = previous.zhidou
    state.zhidouGrantedOn = previous.zhidouGrantedOn
    throw error
  }
}

async function loadRuntime(accountId: string): Promise<AccountRuntimeState | null> {
  const epoch = runtimeEpoch
  const gen = generations.get(accountId) ?? 0
  const [user, memberships] = await Promise.all([
    prisma.user.findUnique({
      where: { id: accountId },
      select: {
        zhidou: true,
        zhidouGrantedOn: true,
        isGuest: true,
        isAdmin: true,
        plan: true,
        planExpiresAt: true
      }
    }),
    prisma.classMember.findMany({
      where: { accountId },
      select: { removedAt: true, vipExpiresAt: true }
    })
  ])
  if (!user) return null

  const now = new Date()
  let classVipUntil: Date | null = null
  for (const member of memberships) {
    if (member.vipExpiresAt && (!classVipUntil || member.vipExpiresAt > classVipUntil)) {
      classVipUntil = member.vipExpiresAt
    }
  }
  const state: AccountRuntimeState = {
    accountId,
    isAdmin: user.isAdmin,
    plan: user.plan,
    planExpiresAt: user.planExpiresAt,
    subscriptionMemberUntil: null,
    classVipUntil,
    inClass: memberships.some(member => member.removedAt == null),
    isGuest: user.isGuest,
    zhidou: user.zhidou,
    zhidouGrantedOn: user.zhidouGrantedOn
  }
  // 缓存被外部失效重建时，若本进程仍有未落库的扣豆，先叠加到内存余额上。
  const pending = pendingByAccount.get(accountId)
  if (pending && pending.length > 0) {
    let zhidou = state.zhidou
    for (const event of pending) zhidou = Math.max(0, zhidou + event.delta)
    state.zhidou = zhidou
  }
  if (!isRuntimeMember(state, now)) {
    const sub = await prisma.subscription.findFirst({
      where: {
        accountId,
        status: 'active',
        endsAt: { gt: now },
        planCode: { in: MEMBER_PLANS }
      },
      orderBy: { endsAt: 'desc' },
      select: { endsAt: true }
    })
    if (sub) state.subscriptionMemberUntil = sub.endsAt
  }
  await maybeGrantDailyZhidou(state, now)
  if (epoch === runtimeEpoch && (generations.get(accountId) ?? 0) === gen) {
    states.set(accountId, state)
  }
  return state
}

async function ensureRuntime(accountId: string): Promise<AccountRuntimeState | null> {
  const existing = loadPromises.get(accountId)
  if (existing) return existing
  const run = loadRuntime(accountId)
  loadPromises.set(accountId, run)
  try {
    return await run
  } finally {
    if (loadPromises.get(accountId) === run) loadPromises.delete(accountId)
  }
}

export async function getRuntimeStatus(userOrLearnerId: string): Promise<RuntimeStatus | null> {
  const { accountId, learnerId } = await resolveAccount(userOrLearnerId)
  const state = states.get(accountId) ?? (await ensureRuntime(accountId))
  if (!state) return null
  const now = new Date()
  await maybeGrantDailyZhidou(state, now)
  const member = isRuntimeMember(state, now)
  return {
    accountId,
    learnerId,
    state,
    member,
    balance: state.zhidou,
    canPlay: member || state.zhidou > 0
  }
}

/** 内存即时扣 10 豆并入待落库队列；返回是否真的扣了（余额已为 0 时不再记流水）。 */
export function applyPenaltyEvent(
  status: RuntimeStatus,
  input: { kind: 'recognition' | 'spelling'; wordId: string; day: string; at: Date }
): PendingZhidouEvent | null {
  const state = status.state
  const next = applyPenalty(state.zhidou)
  const delta = next - state.zhidou
  if (delta === 0) return null
  state.zhidou = next
  const event: PendingZhidouEvent = {
    id: randomUUID(),
    accountId: status.accountId,
    learnerId: status.learnerId,
    wordId: input.wordId,
    kind: input.kind,
    delta,
    balanceAfter: next,
    day: input.day,
    at: input.at
  }
  const list = pendingByAccount.get(status.accountId) ?? []
  list.push(event)
  // Never let a burst of answers grow without bound on a small server. The
  // oldest events remain the first ones flushed; the current balance already
  // reflects every accepted event, so dropping an event would be incorrect.
  // Flush immediately when the soft batch threshold is reached.
  pendingByAccount.set(status.accountId, list)
  if (list.length >= 32) void flushZhidouForAccount(status.accountId)
  return event
}

/**
 * 原子地占用「该学员当天该词拼写扣豆」的唯一名额：首次加载当天已扣记录，
 * 之后同步判断+标记，避免并发请求对同一个词重复扣豆。
 */
export async function claimSpellingCharge(
  learnerId: string,
  wordId: string,
  day: string
): Promise<boolean> {
  let entry = spellingByLearner.get(learnerId)
  if (!entry || entry.day !== day) {
    const rows = await prisma.zhiDouCharge.findMany({
      where: { learnerId, day },
      select: { wordId: true }
    })
    const current = spellingByLearner.get(learnerId)
    if (current && current.day === day) {
      for (const row of rows) current.words.add(row.wordId)
      entry = current
    } else {
      entry = { day, words: new Set(rows.map(row => row.wordId)) }
      spellingByLearner.set(learnerId, entry)
    }
  }
  if (entry.words.has(wordId)) return false
  entry.words.add(wordId)
  return true
}

export function getPendingZhidouEvents(accountId: string): PendingZhidouEvent[] {
  return [...(pendingByAccount.get(accountId) ?? [])]
}

async function doFlushBatch(accountId: string, batch: PendingZhidouEvent[]): Promise<boolean> {
  if (batch.length === 0) return true
  try {
    const wordIds = [...new Set(batch.map(event => event.wordId))]
    const vocab = wordIds.length
      ? await prisma.vocabulary.findMany({
          where: { id: { in: wordIds } },
          select: { id: true, word: true, displayWord: true }
        })
      : []
    const labelById = new Map(
      vocab.map(row => [row.id, (row.displayWord || row.word || '').slice(0, 64)] as const)
    )
    const spellingRows = batch
      .filter(event => event.kind === 'spelling' && event.learnerId)
      .map(event => ({ learnerId: event.learnerId as string, wordId: event.wordId, day: event.day }))

    let persistedBalance = 0
    await prisma.$transaction(async tx => {
      if (spellingRows.length > 0) {
        await tx.zhiDouCharge.createMany({ data: spellingRows, skipDuplicates: true })
      }
      // 流水 id 全局唯一：若上次提交结果不明，已存在的流水不再重复扣减。
      const existingRows = await tx.zhiDouLedger.findMany({
        where: { id: { in: batch.map(event => event.id) } },
        select: { id: true }
      })
      const existingIds = new Set(existingRows.map(row => row.id))
      const fresh = batch.filter(event => !existingIds.has(event.id))
      // 按数据库当前余额相对扣减：其他进程（如 admin-api 调余额/发豆）改过余额时不会把它覆盖掉。
      const user = await tx.user.findUnique({
        where: { id: accountId },
        select: { zhidou: true }
      })
      let balance = user?.zhidou ?? 0
      const ledgerRows = fresh.map(event => {
        balance = Math.max(0, balance + event.delta)
        return {
          id: event.id,
          accountId,
          delta: event.delta,
          balanceAfter: balance,
          reason: 'wrong',
          note: '',
          wordLabel: labelById.get(event.wordId) ?? '',
          createdAt: event.at
        }
      })
      if (fresh.length > 0) {
        await tx.user.update({ where: { id: accountId }, data: { zhidou: balance } })
        await tx.zhiDouLedger.createMany({ data: ledgerRows, skipDuplicates: true })
      }
      persistedBalance = balance
    })
    const state = states.get(accountId)
    if (state) {
      let balance = persistedBalance
      for (const event of pendingByAccount.get(accountId) ?? []) {
        balance = Math.max(0, balance + event.delta)
      }
      state.zhidou = balance
    }
    return true
  } catch (error) {
    const pending = pendingByAccount.get(accountId) ?? []
    pendingByAccount.set(accountId, [...batch, ...pending])
    log('warn', 'zhidou_flush_failed', {
      accountId,
      count: batch.length,
      error: (error as Error).message
    })
    return false
  }
}

async function doFlushAll(accountId: string): Promise<boolean> {
  for (let round = 0; round < PENDING_FLUSH_MAX_ROUNDS; round += 1) {
    const pending = pendingByAccount.get(accountId)
    if (!pending || pending.length === 0) return true
    const batch = pending.splice(0, pending.length)
    const ok = await doFlushBatch(accountId, batch)
    if (!ok) return false
  }
  return (pendingByAccount.get(accountId)?.length ?? 0) === 0
}

/** 把某账号内存里待落库的扣豆一次性写入（同账号串行，失败放回队列等下次重试）。 */
export function flushZhidouForAccount(accountId: string): Promise<boolean> {
  const previous = flushChains.get(accountId) ?? Promise.resolve(true)
  const run = previous.catch(() => false).then(() => doFlushAll(accountId))
  flushChains.set(accountId, run)
  void run
    .finally(() => {
      if (flushChains.get(accountId) === run) flushChains.delete(accountId)
    })
    .catch(() => false)
  return run
}

/** 有 pending 才落库，失败仅记日志，不阻塞取词/开始学习。 */
export async function flushPendingZhidou(accountId: string): Promise<void> {
  if ((pendingByAccount.get(accountId)?.length ?? 0) === 0) return
  await flushZhidouForAccount(accountId)
}

export async function flushPendingZhidouForUser(userOrLearnerId: string): Promise<void> {
  const { accountId } = await resolveAccount(userOrLearnerId)
  await flushPendingZhidou(accountId)
}

export async function flushAllPendingZhidou(): Promise<void> {
  const accounts = [...pendingByAccount.entries()]
    .filter(([, events]) => events.length > 0)
    .map(([accountId]) => accountId)
  await Promise.all(accounts.map(accountId => flushZhidouForAccount(accountId)))
}

/**
 * 账号会员/班级/知豆等状态在外部变化后调用：先把待落库扣豆写掉，再丢弃内存状态，下次访问重新加载。
 */
export async function invalidateAccountRuntime(
  accountId: string,
  options: { flush?: boolean; clearLearnerMappings?: boolean } = {}
): Promise<void> {
  if (options.flush !== false) {
    const ok = await flushZhidouForAccount(accountId)
    // 落库失败时保内存状态，避免丢失待扣豆；下次有变化或定时任务再重试。
    if (!ok) return
  }
  generations.set(accountId, (generations.get(accountId) ?? 0) + 1)
  states.delete(accountId)
  loadPromises.delete(accountId)
  if (options.clearLearnerMappings) {
    for (const [learnerId, mappedAccount] of learnerAccounts) {
      if (mappedAccount === accountId) learnerAccounts.delete(learnerId)
    }
  }
  broadcastRuntimeInvalidation()
}

// 兜底：定时把仍挂在内存里的扣豆落库（主要覆盖未交卷/中途退出/筛选等没有结算点的场景）。
if (process.env.NODE_ENV !== 'test') {
  const timer = setInterval(() => {
    void flushAllPendingZhidou().catch(error =>
      log('warn', 'zhidou_flush_timer_failed', { error: (error as Error).message })
    )
  }, ZHIDOU_FLUSH_INTERVAL_MS)
  timer.unref?.()
}
