import { beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => {
  const tx = {
    vocabularyStat: { update: vi.fn(), create: vi.fn() },
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn()
  }
  return {
    book: { findUnique: vi.fn() },
    vocabularyStat: { findMany: vi.fn() },
    $transaction: vi.fn(),
    tx
  }
})

vi.mock('../prisma/client', () => ({ default: prismaMock }))

import { getDueCount, isRetryableTransactionError, practice } from './training.service'
import { renderMetrics, resetMetrics } from '../middleware/metrics'

function runTransaction(
  implementation: (fn: (tx: typeof prismaMock.tx) => Promise<unknown>) => Promise<unknown>
) {
  prismaMock.$transaction.mockImplementation(implementation)
}

beforeEach(() => {
  vi.clearAllMocks()
  prismaMock.tx.$queryRaw.mockResolvedValue([{ stats: null, typingStats: null, todayRows: null, mark: null }])
  prismaMock.tx.vocabularyStat.create.mockResolvedValue({ wordId: 'w1' })
  prismaMock.tx.vocabularyStat.update.mockResolvedValue({ wordId: 'w1' })
  runTransaction(async fn => fn(prismaMock.tx))
})

describe('practice', () => {
  it('在同一个事务里写入学习状态与训练流水', async () => {
    const result = await practice('learner-1', { wordId: 'w1', type: 'reading', isCorrect: true })

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1)
    expect(prismaMock.$transaction.mock.calls[0][1]).toEqual({ isolationLevel: 'Serializable' })
    expect(prismaMock.tx.vocabularyStat.create).toHaveBeenCalledTimes(1)
    expect(prismaMock.tx.$queryRaw).toHaveBeenCalledOnce()
    const statement = prismaMock.tx.$executeRaw.mock.calls[0][0]
    expect(statement.sql).toContain('INSERT INTO zy_log_training_record')
    expect(statement.values).toEqual(expect.arrayContaining(['learner-1', 'w1', 'reading', true]))
    expect(result.wordId).toBe('w1')
  })

  it('并发冲突时重试事务', async () => {
    resetMetrics()
    prismaMock.$transaction
      .mockRejectedValueOnce({ code: 'P2034' })
      .mockImplementationOnce(async fn => fn(prismaMock.tx))

    await practice('learner-1', { wordId: 'w1', type: 'reading', isCorrect: true })

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(2)
    expect(prismaMock.tx.$executeRaw).toHaveBeenCalledTimes(1)
    const metrics = renderMetrics()
    expect(metrics).toContain('study_tx_requests_total{operation="practice"} 1')
    expect(metrics).toContain('study_tx_failed_total{operation="practice"} 0')
    expect(metrics).toContain('study_tx_retries_total{operation="practice"} 1')
    expect(metrics).toContain('study_tx_enter_ms_count{operation="practice"} 1')
    expect(metrics).toContain('study_tx_work_ms_count{operation="practice"} 1')
  })

  it('前台答题连续冲突后能恢复，且持续失败时有限退出', async () => {
    resetMetrics()
    vi.useFakeTimers()
    try {
      const conflict = { code: 'P2034' }
      // practice 共 3 次尝试（含首次）：连续 2 次冲突后仍能恢复。
      for (let i = 0; i < 2; i++) prismaMock.$transaction.mockRejectedValueOnce(conflict)
      const answer = () => practice('l', { wordId: 'w1', type: 'reading', isCorrect: true })
      const recovered = expect(answer()).resolves.toMatchObject({ wordId: 'w1' })
      await vi.runAllTimersAsync()
      await recovered
      expect(prismaMock.tx.$executeRaw).toHaveBeenCalledOnce()
      prismaMock.$transaction.mockClear().mockRejectedValue(conflict)
      const failed = expect(answer()).rejects.toBe(conflict)
      await vi.runAllTimersAsync()
      await failed
      expect(prismaMock.$transaction).toHaveBeenCalledTimes(3)
      expect(renderMetrics()).toContain('study_tx_requests_total{operation="practice"} 2')
      expect(renderMetrics()).toContain('study_tx_failed_total{operation="practice"} 1')
    } finally {
      vi.useRealTimers()
    }
  })

  it('不可重试的错误直接抛出', async () => {
    const error = new Error('boom')
    prismaMock.$transaction.mockRejectedValueOnce(error)

    await expect(
      practice('learner-1', { wordId: 'w1', type: 'reading', isCorrect: true })
    ).rejects.toThrow('boom')
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1)
  })
})

describe('isRetryableTransactionError', () => {
  it('只重试写冲突与唯一约束错误', () => {
    expect(isRetryableTransactionError({ code: 'P2034' })).toBe(true)
    expect(isRetryableTransactionError({ code: 'P2002' })).toBe(true)
    expect(isRetryableTransactionError({ code: 'P2010', meta: { code: '40001' } })).toBe(true)
    expect(isRetryableTransactionError({ code: 'P2010', meta: { code: '40P01' } })).toBe(true)
    expect(isRetryableTransactionError({ code: 'P2010', meta: { code: '23505' } })).toBe(false)
    expect(isRetryableTransactionError({ code: 'P2025' })).toBe(false)
    expect(isRetryableTransactionError(new Error('boom'))).toBe(false)
    expect(isRetryableTransactionError(null)).toBe(false)
  })
})

describe('getDueCount', () => {
  it('按词去重统计到期待复习', async () => {
    prismaMock.book.findUnique.mockResolvedValue({
      vocabulary: [{ wordId: 'w1' }, { wordId: 'w2' }]
    })
    prismaMock.vocabularyStat.findMany.mockResolvedValue([{ wordId: 'w1' }, { wordId: 'w2' }])

    const result = await getDueCount('learner-1', 'kew4500', 'reading')

    const query = prismaMock.vocabularyStat.findMany.mock.calls[0][0]
    expect(query.distinct).toEqual(['wordId'])
    expect(query.where.due).toEqual({ lte: expect.any(Date) })
    expect(query.where.type).toBe('reading')
    expect(query.take).toBeUndefined()
    expect(result).toEqual({ dueCount: 2, overdueCount: 2 })
  })

  it('词书不存在时返回 0', async () => {
    prismaMock.book.findUnique.mockResolvedValue(null)

    await expect(getDueCount('learner-1', 'missing')).resolves.toEqual({
      dueCount: 0,
      overdueCount: 0
    })
  })
})
