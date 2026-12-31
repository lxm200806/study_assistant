export interface SmartQueueCandidate {
  id: string
  order: number
  score: number
  isNew: boolean
  due: boolean
  /** 到期时间；给出时，同分的词按逾期最久优先。 */
  dueMs?: number | null
  weak: boolean
  recentWrong: boolean
  lapses: number
}

export interface SmartQueueOptions {
  count: number
  dailyNewRemaining: number
  newRatio?: number
  recentWrongRatio?: number
  leechCap?: number
  leechLapses?: number
}

export const SMART_NEW_RATIO = 0.3
export const SMART_RECENT_WRONG_RATIO = 0.2
export const SMART_LEECH_LAPSES = 3
export const SMART_LEECH_CAP = 3
/** 智能推荐每天最多引入的新词数，认读、拼读等各技能分开计。 */
export const DAILY_NEW_WORD_LIMIT = 30

/**
 * 本组还能放几个新词。extraNew 是用户手动点的「再学一组」，不受当天上限限制。
 * newLimitReached：因为上限而没给新词，且词书里还有新词可学。
 */
export function planDailyNew(
  candidates: Array<Pick<SmartQueueCandidate, 'isNew'>>,
  options: { count: number; learnedToday: number; extraNew?: boolean; dailyTarget?: number }
): { dailyNewRemaining: number; newLimitReached: boolean } {
  if (options.extraNew) return { dailyNewRemaining: options.count, newLimitReached: false }
  const target = Math.max(0, Math.floor(options.dailyTarget ?? DAILY_NEW_WORD_LIMIT))
  const left = Math.max(0, target - options.learnedToday)
  return {
    dailyNewRemaining: Math.min(options.count, left),
    newLimitReached: left === 0 && candidates.some(candidate => candidate.isNew)
  }
}

/** FNV-1a，给同一天同一用户同一词一个稳定的微小扰动。 */
export function stableUnit(seed: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0) / 0x100000000
}

/**
 * 智能组卷配比：
 * - 有到期、不稳或最近错词时，这些复习词先占一组的约七成；
 * - 剩下的位置给新词；没有复习词时，整组都是新词；
 * - 没到期的熟词不拿来补满；
 * - 新词仍受当天剩余额度限制；最近错词先占约两成；
 * - leech（累计遗忘 ≥3 次）每场最多 3 个，避免一场全是硬骨头。
 * - 复习词不够七成时，空位给新词；新词额度用完后，再补真正的复习词。
 */
export function pickSmartQueue(candidates: SmartQueueCandidate[], options: SmartQueueOptions): string[] {
  const count = Math.max(0, Math.floor(options.count))
  if (count === 0) return []

  const newRatio = options.newRatio ?? SMART_NEW_RATIO
  const wrongRatio = options.recentWrongRatio ?? SMART_RECENT_WRONG_RATIO
  const leechCap = options.leechCap ?? SMART_LEECH_CAP
  const leechLapses = options.leechLapses ?? SMART_LEECH_LAPSES
  const dailyNewRemaining = Math.max(0, Math.floor(options.dailyNewRemaining))

  const rawNewQuota = count < 5 ? Math.min(1, count) : Math.floor(count * newRatio)
  const newQuota = Math.min(rawNewQuota, dailyNewRemaining)
  const wrongQuota = count < 5 ? 0 : Math.floor(count * wrongRatio)
  const weakTarget = Math.max(0, count - newQuota)

  const dueAt = (candidate: SmartQueueCandidate) => candidate.dueMs ?? Number.MAX_SAFE_INTEGER
  // 先排除所有轮次都不会取的词。新词兼有 recentWrong 时仍受新词上限约束。
  const sorted = candidates
    .filter(c => c.isNew ? dailyNewRemaining > 0 : c.recentWrong ? wrongQuota > 0 : c.due || c.weak)
    .sort((a, b) => b.score - a.score || dueAt(a) - dueAt(b) || a.order - b.order)
  const selected: SmartQueueCandidate[] = []
  const used = new Set<string>()
  let leeches = 0
  let newTaken = 0

  const take = (candidate: SmartQueueCandidate): boolean => {
    if (used.has(candidate.id)) return false
    // 新词额度是硬上限：任何循环（含补救/薄弱补位）都不能绕过。
    if (candidate.isNew && newTaken >= dailyNewRemaining) return false
    const isLeech = candidate.lapses >= leechLapses
    if (isLeech && leeches >= leechCap) return false
    used.add(candidate.id)
    selected.push(candidate)
    if (candidate.isNew) newTaken += 1
    if (isLeech) leeches += 1
    return true
  }

  for (const candidate of sorted) {
    if (selected.length >= wrongQuota) break
    if (!candidate.recentWrong) continue
    take(candidate)
  }

  for (const candidate of sorted) {
    if (selected.length >= weakTarget) break
    if (candidate.recentWrong || candidate.isNew) continue
    if (!candidate.due && !candidate.weak) continue
    take(candidate)
  }

  for (const candidate of sorted) {
    if (selected.length >= count || newTaken >= dailyNewRemaining) break
    if (!candidate.isNew) continue
    take(candidate)
  }

  // 新词额度用完仍不满时，只补到期或不稳的词。最近错词停在前面的两成，没到期的熟词不补。
  for (const candidate of sorted) {
    if (selected.length >= count) break
    if (candidate.recentWrong || candidate.isNew) continue
    if (!candidate.due && !candidate.weak) continue
    take(candidate)
  }

  return selected.map(candidate => candidate.id)
}
