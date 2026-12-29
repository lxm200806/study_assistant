/**
 * 学习机器人（bot/）后台控制通道：控制项与心跳快照都存在 zy_sys_setting。
 *
 * - `bot.control`：admin 后台写入（经 admin-api），机器人每 15 秒轮询（经 api 进程）。
 * - `bot.status`：机器人上报心跳（经 api），admin 后台读取（经 admin-api）。
 * api 与 admin-api 是独立进程，所以这里不做进程内缓存，每次都读库。
 */
import prisma from '../prisma/client'

export const BOT_CONTROL_KEY = 'bot.control'
export const BOT_STATUS_KEY = 'bot.status'

export const BOT_CONCURRENCY_MAX = 200
export const BOT_PAUSED_ACCOUNTS_MAX = 500
export const BOT_ONLINE_MIN_WINDOW_MS = 45_000

export interface BotPlanOverride {
  minMinutes: number
  maxMinutes: number
  capMinutes: number
  longRatio: number
}

export interface BotControl {
  paused: boolean
  /** null = 沿用机器人自己的 BOT_CONCURRENCY */
  concurrency: number | null
  /** null = 沿用机器人自己的时长参数 */
  plan: BotPlanOverride | null
  pausedAccounts: string[]
}

export type BotControlPatch = Partial<BotControl>

export const DEFAULT_BOT_CONTROL: BotControl = {
  paused: false,
  concurrency: null,
  plan: null,
  pausedAccounts: []
}

export type BotAccountState = 'done' | 'running' | 'waiting' | 'paused'

const ACCOUNT_STATES: BotAccountState[] = ['done', 'running', 'waiting', 'paused']

export interface BotStatusAccount {
  u: string
  group: string
  memory: number
  book: string
  status: BotAccountState
  spentMin: number
  targetMin: number
  startMin: number
}

export interface BotStatusConfig {
  concurrency: number
  pollMs: number
  minMinutes: number
  maxMinutes: number
  capMinutes: number
  longRatio: number
  startHour: number
  endHour: number
}

export interface BotStatus {
  at: string
  dateKey: string
  tz: string
  paused: boolean
  concurrency: number
  total: number
  running: number
  done: number
  pending: number
  memory: { '9': number; '8': number; '6': number }
  config: BotStatusConfig
  accounts: BotStatusAccount[]
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function nonNegativeInt(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0
}

export function normalizeBotPlan(input: unknown): BotPlanOverride | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  const minMinutes = finiteNumber(raw.minMinutes)
  const maxMinutes = finiteNumber(raw.maxMinutes)
  const capMinutes = finiteNumber(raw.capMinutes)
  const longRatio = finiteNumber(raw.longRatio)
  if (minMinutes == null || maxMinutes == null || capMinutes == null || longRatio == null) return null
  if (minMinutes < 1 || maxMinutes < 1 || capMinutes < 1 || capMinutes > 1440) return null
  if (minMinutes > maxMinutes || maxMinutes > capMinutes) return null
  if (longRatio < 0 || longRatio > 1) return null
  return { minMinutes, maxMinutes, capMinutes, longRatio }
}

/** 把库里读出的/外部传入的控制对象收敛成合法形态，非法字段回退默认值。 */
export function normalizeBotControl(input: unknown): BotControl {
  const raw = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const concurrency = finiteNumber(raw.concurrency)
  const pausedAccounts: string[] = []
  if (Array.isArray(raw.pausedAccounts)) {
    const seen = new Set<string>()
    for (const item of raw.pausedAccounts) {
      if (typeof item !== 'string') continue
      const name = item.trim()
      if (name.length === 0 || name.length > 64 || seen.has(name)) continue
      seen.add(name)
      pausedAccounts.push(name)
      if (pausedAccounts.length >= BOT_PAUSED_ACCOUNTS_MAX) break
    }
  }
  return {
    paused: raw.paused === true,
    concurrency:
      concurrency != null &&
      Number.isInteger(concurrency) &&
      concurrency >= 1 &&
      concurrency <= BOT_CONCURRENCY_MAX
        ? concurrency
        : null,
    plan: normalizeBotPlan(raw.plan),
    pausedAccounts
  }
}

/** 合并补丁：字段缺省（undefined）保持不变；显式 null 清空（并发/时长回到机器人默认）；pausedAccounts 整体替换。 */
export function mergeBotControlPatch(current: BotControl, patch: BotControlPatch): BotControl {
  const base = normalizeBotControl(current)
  return normalizeBotControl({
    paused: patch.paused !== undefined ? patch.paused : base.paused,
    concurrency: patch.concurrency !== undefined ? patch.concurrency : base.concurrency,
    plan: patch.plan !== undefined ? patch.plan : base.plan,
    pausedAccounts: patch.pausedAccounts !== undefined ? patch.pausedAccounts : base.pausedAccounts
  })
}

export function isBotStatusOnline(
  status: BotStatus | null,
  now: number = Date.now(),
  windowMs?: number
): boolean {
  if (!status || typeof status.at !== 'string') return false
  const at = Date.parse(status.at)
  if (!Number.isFinite(at)) return false
  const pollMs =
    status.config && Number.isFinite(status.config.pollMs) && status.config.pollMs > 0
      ? status.config.pollMs
      : 15_000
  const window = windowMs ?? Math.max(BOT_ONLINE_MIN_WINDOW_MS, pollMs * 3)
  return now - at <= window
}

/** 指定时区下的 YYYY-MM-DD（机器人心跳里的 dateKey 时区）。 */
export function dateKeyInTimezone(timeZone: string, now: number = Date.now()): string {
  const tz = timeZone && timeZone.trim().length > 0 ? timeZone.trim() : 'Asia/Shanghai'
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date(now))
    const pick = (type: string) => parts.find(part => part.type === type)?.value ?? ''
    return `${pick('year')}-${pick('month')}-${pick('day')}`
  } catch {
    return new Date(now).toISOString().slice(0, 10)
  }
}

/** 校验/收敛机器人上报的心跳；缺少 at/dateKey 视为非法返回 null。 */
export function sanitizeBotStatus(input: unknown): BotStatus | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  const at = typeof raw.at === 'string' ? raw.at : ''
  const dateKey = typeof raw.dateKey === 'string' ? raw.dateKey : ''
  if (!Number.isFinite(Date.parse(at)) || dateKey.length === 0) return null
  const cfgRaw =
    raw.config && typeof raw.config === 'object' ? (raw.config as Record<string, unknown>) : {}
  const memRaw =
    raw.memory && typeof raw.memory === 'object' ? (raw.memory as Record<string, unknown>) : {}
  const accounts: BotStatusAccount[] = []
  if (Array.isArray(raw.accounts)) {
    for (const item of raw.accounts.slice(0, 1000)) {
      if (!item || typeof item !== 'object') continue
      const acc = item as Record<string, unknown>
      const u = typeof acc.u === 'string' ? acc.u.trim() : ''
      if (u.length === 0) continue
      const state = ACCOUNT_STATES.includes(acc.status as BotAccountState)
        ? (acc.status as BotAccountState)
        : 'waiting'
      accounts.push({
        u: u.slice(0, 64),
        group: typeof acc.group === 'string' ? acc.group.slice(0, 40) : '',
        memory: nonNegativeInt(acc.memory),
        book: typeof acc.book === 'string' ? acc.book.slice(0, 80) : '',
        status: state,
        spentMin: nonNegativeInt(acc.spentMin),
        targetMin: nonNegativeInt(acc.targetMin),
        startMin: nonNegativeInt(acc.startMin)
      })
    }
  }
  const longRatioRaw = finiteNumber(cfgRaw.longRatio) ?? 0
  return {
    at,
    dateKey,
    tz: typeof raw.tz === 'string' && raw.tz.trim().length > 0 ? raw.tz.trim() : 'Asia/Shanghai',
    paused: raw.paused === true,
    concurrency: nonNegativeInt(raw.concurrency) || 1,
    total: nonNegativeInt(raw.total) || accounts.length,
    running: nonNegativeInt(raw.running),
    done: nonNegativeInt(raw.done),
    pending: nonNegativeInt(raw.pending),
    memory: {
      '9': nonNegativeInt(memRaw['9']),
      '8': nonNegativeInt(memRaw['8']),
      '6': nonNegativeInt(memRaw['6'])
    },
    config: {
      concurrency: nonNegativeInt(cfgRaw.concurrency) || 1,
      pollMs: nonNegativeInt(cfgRaw.pollMs) || 15_000,
      minMinutes: nonNegativeInt(cfgRaw.minMinutes),
      maxMinutes: nonNegativeInt(cfgRaw.maxMinutes),
      capMinutes: nonNegativeInt(cfgRaw.capMinutes),
      longRatio: Math.min(1, Math.max(0, longRatioRaw)),
      startHour: nonNegativeInt(cfgRaw.startHour),
      endHour: nonNegativeInt(cfgRaw.endHour)
    },
    accounts
  }
}

async function readSetting(key: string): Promise<string | null> {
  const row = await prisma.systemSetting.findUnique({ where: { key } })
  return row?.value ?? null
}

async function writeSetting(key: string, value: string): Promise<void> {
  await prisma.systemSetting.upsert({
    where: { key },
    create: { key, value },
    update: { value }
  })
}

export async function getBotControl(): Promise<BotControl> {
  const raw = await readSetting(BOT_CONTROL_KEY)
  if (!raw) return normalizeBotControl(null)
  try {
    return normalizeBotControl(JSON.parse(raw))
  } catch {
    return normalizeBotControl(null)
  }
}

export async function saveBotControl(control: BotControl): Promise<BotControl> {
  const normalized = normalizeBotControl(control)
  await writeSetting(BOT_CONTROL_KEY, JSON.stringify(normalized))
  return normalized
}

export async function updateBotControl(patch: BotControlPatch): Promise<BotControl> {
  const current = await getBotControl()
  const next = mergeBotControlPatch(current, patch)
  await writeSetting(BOT_CONTROL_KEY, JSON.stringify(next))
  return next
}

export async function getBotStatus(): Promise<BotStatus | null> {
  const raw = await readSetting(BOT_STATUS_KEY)
  if (!raw) return null
  try {
    return sanitizeBotStatus(JSON.parse(raw))
  } catch {
    return null
  }
}

export async function saveBotStatus(status: BotStatus): Promise<BotStatus> {
  const cleaned = sanitizeBotStatus(status)
  if (!cleaned) throw new Error('INVALID_BOT_STATUS')
  await writeSetting(BOT_STATUS_KEY, JSON.stringify(cleaned))
  return cleaned
}
