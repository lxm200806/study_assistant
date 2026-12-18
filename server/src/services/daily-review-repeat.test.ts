import { describe, expect, it } from 'vitest'
import { readAllowRepeat, sameDayRepeatRole, withAllowRepeat } from './daily-review.service'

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
