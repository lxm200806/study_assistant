import { describe, expect, it } from 'vitest'
import { zhidouEntryTitle } from './zhidou-ledger'

describe('知豆流水标题', () => {
  it('答错带上单词', () => {
    expect(zhidouEntryTitle('wrong', 'apple')).toBe('答错 apple')
    expect(zhidouEntryTitle('wrong', '')).toBe('答错')
  })

  it('赠送和扣除用固定说法', () => {
    expect(zhidouEntryTitle('daily', '')).toBe('每日赠送')
    expect(zhidouEntryTitle('gift', '')).toBe('活动赠送')
    expect(zhidouEntryTitle('deduct', '')).toBe('扣除')
    expect(zhidouEntryTitle('consume', '')).toBe('消耗')
  })
})
