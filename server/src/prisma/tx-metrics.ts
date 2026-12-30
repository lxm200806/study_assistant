import type { Prisma } from '@prisma/client'
import { studyGate } from './study-gate'

export type SettlementOperation = 'session_lazy' | 'typing_lazy' | 'typing_flush' | 'background' | 'settle'
export type StudyOperation = 'practice' | 'typing' | 'complete' | SettlementOperation
const totals = new Map<StudyOperation, {
  retries: number; count: number; enter: number; work: number; requests: number; failed: number; admission: number
}>()

export function studyTxFailed(operation: StudyOperation) {
  const stats = totals.get(operation)
  if (stats) stats.failed++
}

/** 创建回调到进入事务包含等连接、BEGIN 和调度；work 只含回调，不含提交。 */
export function timedStudyTx<T>(
  operation: StudyOperation,
  retry: boolean,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  queuedAt: number
) {
  let stats = totals.get(operation)
  if (!stats) {
    stats = { retries: 0, count: 0, enter: 0, work: 0, requests: 0, failed: 0, admission: 0 }
    totals.set(operation, stats)
  }
  if (retry) stats.retries++
  else stats.requests++
  const start = performance.now()
  stats.admission += start - queuedAt
  return async (tx: Prisma.TransactionClient) => {
    const entered = performance.now()
    try {
      return await fn(tx)
    } finally {
      stats.count++
      stats.enter += entered - start
      stats.work += performance.now() - entered
    }
  }
}

export function renderStudyTxMetrics(): string[] {
  const lines = [
    `study_write_limit ${studyGate.limit}`,
    `study_write_active ${studyGate.running}`,
    `study_write_waiting ${studyGate.waiting}`
  ]
  for (const [operation, stats] of totals) {
    const label = `{operation="${operation}"}`
    lines.push(`study_tx_requests_total${label} ${stats.requests}`)
    lines.push(`study_tx_failed_total${label} ${stats.failed}`)
    lines.push(`study_tx_retries_total${label} ${stats.retries}`)
    lines.push(`study_tx_admission_ms_sum${label} ${stats.admission}`)
    lines.push(`study_tx_admission_ms_count${label} ${stats.requests + stats.retries}`)
    for (const part of ['enter', 'work'] as const) {
      lines.push(`study_tx_${part}_ms_count${label} ${stats.count}`, `study_tx_${part}_ms_sum${label} ${stats[part]}`)
    }
  }
  return lines
}

export function resetStudyTxMetrics(): void {
  totals.clear()
}
