import { describe, expect, it } from 'vitest'
import { buildCharMarks } from '@/utils/typing-char-state'

describe('typing char marks', () => {
  it('marks correct, wrong and pending characters', () => {
    expect(buildCharMarks('cake', 'ca')).toEqual([
      { char: 'c', state: 'correct' },
      { char: 'a', state: 'correct' },
      { char: 'k', state: 'pending' },
      { char: 'e', state: 'pending' }
    ])
    expect(buildCharMarks('cake', 'cb')).toEqual([
      { char: 'c', state: 'correct' },
      { char: 'a', state: 'wrong' },
      { char: 'k', state: 'pending' },
      { char: 'e', state: 'pending' }
    ])
  })

  it('ignores extra typed characters', () => {
    expect(buildCharMarks('a', 'abc')).toEqual([{ char: 'a', state: 'correct' }])
  })
})
