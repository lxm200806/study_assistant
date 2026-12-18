export const USERNAME_WAITS_MS = [0, 10_000, 30_000, 60_000, 10 * 60_000]
export const SMS_WAITS_MS = [0, 60_000, 5 * 60_000]

export type VisitQuota = {
  count: number
  lastAt: number
  day: string
}

export function visitDecision(
  quota: VisitQuota | null,
  now: number,
  today: string,
  waits: number[]
): { ok: true; count: number } | { ok: false; waitMs: number; tomorrow: true } | { ok: false; waitMs: number } {
  const fresh = quota == null || quota.day !== today
  const count = fresh ? 0 : quota.count
  const lastAt = fresh ? 0 : quota.lastAt
  if (count >= waits.length) return { ok: false, waitMs: 0, tomorrow: true }
  const wait = waits[count]
  if (count > 0 && now - lastAt < wait) {
    return { ok: false, waitMs: wait - (now - lastAt) }
  }
  return { ok: true, count: count + 1 }
}

export function cooldownAfter(count: number, waits: number[]): { cooldownMs: number; tomorrow: boolean } {
  if (count >= waits.length) return { cooldownMs: 0, tomorrow: true }
  return { cooldownMs: waits[count], tomorrow: false }
}

export function waitText(waitMs: number, tomorrow: boolean): string {
  if (tomorrow) return '明天再试'
  const seconds = Math.max(1, Math.ceil(waitMs / 1000))
  if (seconds < 60) return `请${seconds}秒后再试`
  const minutes = Math.ceil(seconds / 60)
  return `请${minutes}分钟后再试`
}

export class RegisterWaitError extends Error {
  waitMs: number
  tomorrow: boolean

  constructor(message: string, waitMs: number, tomorrow: boolean) {
    super(message)
    this.waitMs = waitMs
    this.tomorrow = tomorrow
  }
}
