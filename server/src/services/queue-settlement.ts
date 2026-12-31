import prisma from '../prisma/client'
import type { DailyWordReview } from '@prisma/client'
import { runSerializable } from '../prisma/tx'
import { todayKey } from '../utils/date-key'
import { log } from '../utils/logger'
import {
  pendingSettlementWhere, readAllowRepeat, settleDailyReviewsInTx, settlePendingDailyReviews,
  type DailyReviewSkill
} from './daily-review.service'

type Source = 'session_lazy' | 'typing_lazy'
type Scope = { has(wordId: string): boolean; ids?: readonly string[] }
const MAX_LEARNERS = 1024
const BATCH = 64

function scopeWordIds(scope: Scope): string[] | undefined {
  if (!scope.ids || scope.ids.length === 0) return undefined
  // Keep the query parameter bounded even if a caller accidentally passes a
  // repeated/oversized scope. The book cache is already the source of truth.
  return [...new Set(scope.ids)].slice(0, 20_000)
}
// 这里只存唤醒提示。未落分的日行是持久化依据，交卷/再次取词也能捡起。
type ScoreHint = Pick<DailyWordReview, 'wordId' | 'date' | 'skill' | 'updatedAt'>
const jobs = new Map<string, Map<string, ScoreHint>>()
// Lazy settlement must never hold the session/typing queue response open.
// Coalesce repeated requests by learner and let the background worker retry.
const lazySettlementJobs = new Map<string, Set<string>>()
/** 取词里读日行这一段的耗时，按是否触发后台结算分开。 */
const fetchTotals = new Map<string, { count: number; ms: number }>()
let active: Promise<void> | undefined
let lazyActive: Promise<void> | undefined
let timer: ReturnType<typeof setInterval> | undefined
let overflow = 0
let lazySettlementOverflow = 0
let nextRecovery = 0
let cursor: Pick<DailyWordReview, 'learnerId' | 'wordId' | 'skill' | 'date'> | undefined

function enqueue(learnerId: string, { wordId, date, skill, updatedAt }: ScoreHint) {
  const words = jobs.get(learnerId) ?? new Map<string, ScoreHint>()
  const key = `${date}:${skill}:${wordId}`
  if ((!jobs.has(learnerId) && jobs.size >= MAX_LEARNERS) || (words.size >= BATCH && !words.has(key))) {
    overflow++
    return
  }
  words.set(key, { wordId, date, skill, updatedAt })
  jobs.set(learnerId, words)
}

/** 日上限按全部词书统计；补救、结算仅限本书。调度、跨技能联动、隔日行仍先同步。 */
export async function loadQueueDaily(
  learnerId: string, source: Source, scope: Scope, skill: DailyReviewSkill | undefined,
  now: Date, smart = true
) {
  const started = performance.now()
  const today = todayKey(now)
  const settleSkill = source === 'typing_lazy' ? 'typing' : undefined
  const pending = pendingSettlementWhere(learnerId, { skill: settleSkill }, today)
  const wordIds = scopeWordIds(scope)
  const scopeFilter = wordIds ? { wordId: { in: wordIds } } : {}
  const rows = await prisma.dailyWordReview.findMany({
    where: smart
      ? {
          learnerId,
          // 日上限按全部词书统计，当日行不按本书过滤；只把待结算行收窄到本书。
          OR: [{ date: today, ...(skill ? { skill } : {}) }, { ...pending, ...scopeFilter }]
        }
      : { ...pending, ...scopeFilter },
    take: 2_000,
    select: {
      wordId: true, skill: true, date: true, lastCorrect: true, modeStats: true,
      wasReview: true, settledAt: true, scoreSettledAt: true, updatedAt: true
    }
  })
  const required = new Set<string>()
  const later: ScoreHint[] = []
  const current: typeof rows = []
  let newWordsToday = 0
  for (const row of rows) {
    const inBook = scope.has(row.wordId)
    if (row.date === today && (!skill || row.skill === skill)) {
      if (!row.wasReview && !row.settledAt) newWordsToday++
      if (skill && inBook) current.push(row)
    }
    if (!inBook || (row.date === today && !row.lastCorrect)) continue
    if (row.scoreSettledAt && (!row.wasReview || row.settledAt)) continue
    if (smart && row.date === today && !row.wasReview && row.skill !== 'typing' && !readAllowRepeat(row.modeStats)) {
      later.push(row)
    } else {
      required.add(row.wordId)
    }
  }
  if (required.size) {
    const pending = lazySettlementJobs.get(learnerId) ?? new Set<string>()
    for (const wordId of required) {
      if (pending.size >= 256) {
        lazySettlementOverflow++
        break
      }
      pending.add(`${settleSkill ?? 'all'}:${wordId}`)
    }
    lazySettlementJobs.set(learnerId, pending)
  }
  const metric = `${source}:${required.size ? 'enqueue' : 'read'}`
  const total = fetchTotals.get(metric) ?? { count: 0, ms: 0 }
  total.count++
  total.ms += performance.now() - started
  fetchTotals.set(metric, total)
  for (const row of later) if (!required.has(row.wordId)) enqueue(learnerId, row)
  return {
    rows: current,
    newWordsToday,
    settled: false,
    settlementQueued: required.size > 0,
    settledWordIds: []
  }
}

/** 从持久日行分批恢复重启/冲突后遗漏的提示，不碰正在答题的活跃行。 */
export async function recoverScoreJobs(now = new Date()) {
  const rows = await prisma.dailyWordReview.findMany({
    where: {
      wasReview: false, scoreSettledAt: null, lastCorrect: true, skill: { not: 'typing' },
      updatedAt: { lt: new Date(now.getTime() - 15 * 60_000) }
    },
    ...(cursor ? { cursor: { learnerId_wordId_skill_date: cursor }, skip: 1 } : {}),
    orderBy: [{ learnerId: 'asc' }, { wordId: 'asc' }, { skill: 'asc' }, { date: 'asc' }],
    select: { learnerId: true, wordId: true, skill: true, date: true, updatedAt: true, modeStats: true },
    take: BATCH
  })
  for (const row of rows) if (!readAllowRepeat(row.modeStats)) enqueue(row.learnerId, row)
  const last = rows[BATCH - 1]
  cursor = last ? { learnerId: last.learnerId, wordId: last.wordId, skill: last.skill, date: last.date } : undefined
  nextRecovery = Date.now() + (cursor ? 1000 : 300_000)
}

/** Drain one coalesced lazy-settlement learner outside the request path. */
async function drainLazySettlementJob() {
  if (lazyActive) return lazyActive
  const next = lazySettlementJobs.entries().next().value as [string, Set<string>] | undefined
  if (!next) return
  const [learnerId, hints] = next
  lazySettlementJobs.delete(learnerId)
  const bySkill = new Map<DailyReviewSkill | undefined, string[]>()
  for (const value of hints) {
    const separator = value.indexOf(':')
    const skill: DailyReviewSkill | undefined = value.slice(0, separator) === 'typing' ? 'typing' : undefined
    const wordId = value.slice(separator + 1)
    if (!wordId) continue
    const ids = bySkill.get(skill) ?? []
    ids.push(wordId)
    bySkill.set(skill, ids)
  }
  lazyActive = (async () => {
    for (const [skill, wordIds] of bySkill) {
      await settlePendingDailyReviews(
        learnerId,
        { skill, wordIds, now: new Date(), maxTxAttempts: 2 },
        'background'
      )
    }
  })().finally(() => { lazyActive = undefined })
  return lazyActive
}

/** 一次只占一个事务。再次检查时间、最后一次对错和结算标记，绝不重放旧快照。 */
export async function drainScoreJob() {
  await drainLazySettlementJob()
  if (active) return active
  const next = jobs.entries().next().value
  if (!next) {
    if (Date.now() < nextRecovery) return
    nextRecovery = Date.now() + 60_000
    active = recoverScoreJobs()
  } else {
    const [learnerId, words] = next
    jobs.delete(learnerId)
    active = runSerializable(async tx => {
      await settleDailyReviewsInTx(tx, learnerId, { scoreOnly: [...words.values()] })
    }, 1, 'background', learnerId)
  }
  active = active.finally(() => { active = undefined })
  return active
}

export function scoreJobMetrics() {
  return [
    `study_score_queue_learners ${jobs.size}`,
    `study_score_queue_active ${Number(!!active)}`,
    `study_score_queue_overflow_total ${overflow}`,
    `study_lazy_settlement_queue_learners ${lazySettlementJobs.size}`,
    `study_lazy_settlement_overflow_total ${lazySettlementOverflow}`,
    `study_lazy_settlement_active ${Number(!!lazyActive)}`,
    ...[...fetchTotals].flatMap(([metric, total]) => {
      const [source, path] = metric.split(':')
      const label = `{source="${source}",path="${path}"}`
      return [`study_fetch_daily_ms_count${label} ${total.count}`, `study_fetch_daily_ms_sum${label} ${total.ms}`]
    })
  ]
}

export function startScoreJobs() {
  if (timer) return
  nextRecovery = 0
  timer = setInterval(() => {
    void drainScoreJob().catch(error => log('warn', 'score_job_failed', { error: (error as Error).message }))
  }, 50)
  timer.unref()
}

export async function stopScoreJobs() {
  clearInterval(timer)
  timer = undefined
  await active?.catch(() => {})
  jobs.clear()
  lazySettlementJobs.clear()
  cursor = undefined
}
