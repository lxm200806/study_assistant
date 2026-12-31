import prisma from '../prisma/client'
import type { DailyWordReview } from '@prisma/client'
import { runSerializable } from '../prisma/tx'
import { todayKey } from '../utils/date-key'
import { log } from '../utils/logger'
import {
  pendingSettlementWhere, readAllowRepeat, settleDailyReviewsInTx, settlePendingDailyReviews,
  type DailyReviewSkill
} from './daily-review.service'
import { drainLearningProjectionJob } from './learning-projection.service'

type Source = 'session_lazy' | 'typing_lazy'
type Scope = { has(wordId: string): boolean; ids?: readonly string[] }
const MAX_LEARNERS = 1024
const BATCH = 64
const PENDING_ROW_LIMIT = 2_000
const PENDING_SCOPE_LIMIT = 20_000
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

/** 日上限按全部词书统计；补救和后台结算仅限当前范围。 */
export async function loadQueueDaily(
  learnerId: string, source: Source, scope: Scope, skill: DailyReviewSkill | undefined,
  now: Date, smart = true
) {
  const started = performance.now()
  const today = todayKey(now)
  const settleSkill = source === 'typing_lazy' ? 'typing' : undefined
  const wordIds = scope.ids && [...new Set(scope.ids)]
  const emptyScope = wordIds?.length === 0
  const todayWhere = { learnerId, date: today, ...(skill ? { skill } : {}) }
  const daily = prisma.dailyWordReview
  const [newWordsToday, current, pendingRows] = await Promise.all([
    // Do not filter by book or limit the count. Both correct and incorrect new attempts count.
    smart ? daily.count({ where: { ...todayWhere, wasReview: false, settledAt: null } }) : 0,
    // All current rows are needed for same-day remediation / repeat rules, even
    // when there is a large pending backlog. For a has-only or oversized scope,
    // use the learner/day/skill index and apply the scope in memory.
    smart && skill && !emptyScope ? daily.findMany({
      where: {
        ...todayWhere,
        ...(wordIds && wordIds.length <= PENDING_SCOPE_LIMIT ? { wordId: { in: wordIds } } : {})
      },
      select: { wordId: true, lastCorrect: true, modeStats: true }
    }) : [],
    !emptyScope ? daily.findMany({
      where: {
        ...pendingSettlementWhere(learnerId, { skill: settleSkill }, today),
        ...(wordIds ? { wordId: { in: wordIds.slice(0, PENDING_SCOPE_LIMIT) } } : {})
      },
      // Drain older rows first; rows beyond this batch remain recoverable from disk.
      orderBy: [{ date: 'asc' }, { wordId: 'asc' }, { skill: 'asc' }],
      take: PENDING_ROW_LIMIT,
      select: { wordId: true, skill: true, date: true, wasReview: true, modeStats: true, updatedAt: true }
    }) : []
  ])
  const required = new Set<string>()
  const later: ScoreHint[] = []
  for (const row of pendingRows) {
    if (!scope.has(row.wordId)) continue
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
    rows: current.filter(row => scope.has(row.wordId)),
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
      date: { lt: todayKey(now) },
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
  void drainLearningProjectionJob().catch(error => log('warn', 'learning_projection_failed', { error: (error as Error).message }))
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
