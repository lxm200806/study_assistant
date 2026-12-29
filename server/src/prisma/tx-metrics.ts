import type { Prisma } from '@prisma/client'

export type StudyOperation = 'practice' | 'typing' | 'settle' | 'complete'
const totals = new Map<StudyOperation, { retries: number; count: number; enter: number; work: number }>()

/** 创建回调到进入事务包含等连接、BEGIN 和调度；work 只含回调，不含提交。 */
export function timedStudyTx<T>(
  operation: StudyOperation,
  retry: boolean,
  fn: (tx: Prisma.TransactionClient) => Promise<T>
) {
  let stats = totals.get(operation)
  if (!stats) {
    stats = { retries: 0, count: 0, enter: 0, work: 0 }
    totals.set(operation, stats)
  }
  if (retry) stats.retries++
  const start = performance.now()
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
  const lines: string[] = []
  for (const [operation, stats] of totals) {
    const label = `{operation="${operation}"}`
    lines.push(`study_tx_retries_total${label} ${stats.retries}`)
    for (const part of ['enter', 'work'] as const) {
      lines.push(`study_tx_${part}_ms_count${label} ${stats.count}`, `study_tx_${part}_ms_sum${label} ${stats[part]}`)
    }
  }
  return lines
}

export function resetStudyTxMetrics(): void {
  totals.clear()
}
