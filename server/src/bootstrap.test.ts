import { describe, expect, it, vi } from 'vitest'

const backfill = vi.hoisted(() => vi.fn())

vi.mock('./chinese/materials', () => ({ seedChineseIfEmpty: vi.fn() }))
vi.mock('./services/admin-seed.service', () => ({ ensureAdminUser: vi.fn() }))
vi.mock('./services/book.service', () => ({ initBooks: vi.fn(async () => ({ failures: [] })) }))
vi.mock('./utils/seed', () => ({ initVocabulary: vi.fn() }))
vi.mock('./services/billing.service', () => ({ ensureBillingPlansOnce: vi.fn() }))
vi.mock('./entitlements/seed', () => ({ backfillLegacyPremiumGrants: vi.fn() }))
vi.mock('./services/word-score-backfill', () => ({ runWordScoreBackfillOnce: backfill }))

import { bootstrap, getBootState } from './bootstrap'

describe('bootstrap score backfill', () => {
  it('is ready without waiting for the backfill, then reports failed words', async () => {
    let finish: (value: { words: number; failed: number }) => void = () => {}
    backfill.mockReturnValue(new Promise(resolve => { finish = resolve }))

    await bootstrap()
    expect(backfill).toHaveBeenCalledTimes(1)
    expect(getBootState()).toMatchObject({ ready: true, errors: [] })

    finish({ words: 3, failed: 1 })
    await vi.waitFor(() => expect(getBootState().errors.join()).toContain('word-score-backfill'))
  })
})
