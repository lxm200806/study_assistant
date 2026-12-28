import { describe, expect, it } from 'vitest'
import { readAllowRepeat, sameDayRepeatRole, withAllowRepeat } from './daily-review.service'
import { settlementTime } from './review-engine.service'

describe('settlement time', () => {
  const row = { date: '2027-01-05', updatedAt: new Date('2027-01-05T21:00:00+08:00') }

  it('is the last answer of that day, not the time the app was opened again', () => {
    expect(settlementTime(row, null)).toEqual(row.updatedAt)
  })

  it('never runs past the end of the day the words were answered', () => {
    const touchedLater = { ...row, updatedAt: new Date('2027-02-04T09:00:00+08:00') }
    expect(settlementTime(touchedLater, null)).toEqual(new Date('2027-01-05T23:59:59.999+08:00'))
  })

  it('never moves before the previous review', () => {
    const lastReview = new Date('2027-01-06T08:00:00+08:00')
    expect(settlementTime(row, lastReview)).toEqual(lastReview)
  })
})

describe('same-day repeat role', () => {
  it('答错必须再出现，无论自评熟不熟悉', () => {
    expect(sameDayRepeatRole(false, false)).toBe('must')
    expect(sameDayRepeatRole(false, true)).toBe('must')
  })

  it('熟悉且答对不再出现，不熟悉但答对可以再出现', () => {
    expect(sameDayRepeatRole(true, false)).toBe('exclude')
    expect(sameDayRepeatRole(true, true)).toBe('eligible')
  })

  it('可复现标记能写入并清除，其它字段保留', () => {
    const stored = withAllowRepeat({ keep: 1 }, true)
    expect(readAllowRepeat(stored)).toBe(true)
    expect((stored as { keep?: number }).keep).toBe(1)
    const cleared = withAllowRepeat(stored, false)
    expect(readAllowRepeat(cleared)).toBe(false)
    expect((cleared as { keep?: number }).keep).toBe(1)
  })
})
