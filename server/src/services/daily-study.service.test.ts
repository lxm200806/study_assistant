import { describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => ({ dailyStudyLog: {} }))
vi.mock('../prisma/client', () => ({ default: prismaMock }))

import { recordDailyStudyInTx } from './daily-study.service'

interface StudyRow {
  learnerId: string
  date: string
  wordCount: number
  phraseCount: number
  streak: number
  durationMs: number
  zhiyuScore: number
}

interface DateWhere {
  where: { learnerId_date: { learnerId: string; date: string } }
}

function row(overrides: Partial<StudyRow> & Pick<StudyRow, 'date'>): StudyRow {
  return {
    learnerId: 'u1',
    wordCount: 0,
    phraseCount: 0,
    streak: 0,
    durationMs: 0,
    zhiyuScore: 0,
    ...overrides
  }
}

function makeTx(initial: StudyRow[]) {
  const rows = new Map(initial.map(item => [`${item.learnerId}:${item.date}`, { ...item }]))
  const findUnique = vi.fn(async ({ where }: DateWhere) => {
    const key = `${where.learnerId_date.learnerId}:${where.learnerId_date.date}`
    const found = rows.get(key)
    return found ? { ...found } : null
  })
  const update = vi.fn(
    async ({
      where,
      data
    }: DateWhere & {
      data: {
        wordCount?: { increment: number }
        phraseCount?: { increment: number }
        streak?: number
      }
    }) => {
      const key = `${where.learnerId_date.learnerId}:${where.learnerId_date.date}`
      const current = rows.get(key)!
      const next: StudyRow = {
        ...current,
        wordCount: current.wordCount + (data.wordCount?.increment ?? 0),
        phraseCount: current.phraseCount + (data.phraseCount?.increment ?? 0),
        streak: data.streak ?? current.streak
      }
      rows.set(key, next)
      return { ...next }
    }
  )
  const create = vi.fn(async ({ data }: { data: Partial<StudyRow> & Pick<StudyRow, 'date'> }) => {
    const next = row(data)
    rows.set(`${next.learnerId}:${next.date}`, next)
    return { ...next }
  })
  const tx = {
    dailyStudyLog: { findUnique, update, create }
  } as unknown as Parameters<typeof recordDailyStudyInTx>[0]
  return { tx, rows, findUnique, update, create }
}

const NOW = new Date('2026-12-27T10:00:00+08:00')
const TODAY = '2026-12-27'
const YESTERDAY = '2026-12-26'

describe('recordDailyStudyInTx streak', () => {
  it('sets streak when today row was pre-created with 0 by duration or score snapshot', async () => {
    const { tx, update } = makeTx([
      row({ date: TODAY, wordCount: 0, phraseCount: 0, streak: 0, durationMs: 120000 }),
      row({ date: YESTERDAY, wordCount: 20, phraseCount: 2, streak: 4 })
    ])

    const result = await recordDailyStudyInTx(tx, 'u1', 2, 1, NOW)

    expect(result).toMatchObject({ wordCount: 2, phraseCount: 1, streak: 5 })
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ streak: 5 })
      })
    )
  })

  it('repairs a legacy today row that already has words but streak 0', async () => {
    const { tx } = makeTx([
      row({ date: TODAY, wordCount: 3, phraseCount: 0, streak: 0 }),
      row({ date: YESTERDAY, wordCount: 10, phraseCount: 0, streak: 2 })
    ])

    const result = await recordDailyStudyInTx(tx, 'u1', 1, 0, NOW)
    expect(result).toMatchObject({ wordCount: 4, streak: 3 })
  })

  it('keeps a positive streak and does not re-read yesterday on later increments', async () => {
    const { tx, findUnique } = makeTx([
      row({ date: TODAY, wordCount: 10, phraseCount: 0, streak: 3 }),
      row({ date: YESTERDAY, wordCount: 99, phraseCount: 0, streak: 2 })
    ])

    const result = await recordDailyStudyInTx(tx, 'u1', 2, 0, NOW)
    expect(result).toMatchObject({ wordCount: 12, streak: 3 })
    expect(findUnique).toHaveBeenCalledTimes(1)
  })

  it('computes streak from yesterday when creating the first row today', async () => {
    const withPrev = makeTx([row({ date: YESTERDAY, wordCount: 5, phraseCount: 1, streak: 6 })])
    await expect(recordDailyStudyInTx(withPrev.tx, 'u1', 1, 0, NOW)).resolves.toMatchObject({
      wordCount: 1,
      phraseCount: 0,
      streak: 7
    })

    const fresh = makeTx([])
    await expect(recordDailyStudyInTx(fresh.tx, 'u1', 1, 0, NOW)).resolves.toMatchObject({
      streak: 1
    })
  })
})
