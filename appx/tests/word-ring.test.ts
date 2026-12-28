import { describe, expect, it } from 'vitest'
import { isWordDue, ringStyle, scoreFormula } from '../utils/word-ring'

const word = (overrides: Record<string, unknown> = {}) => ({
  scorePracticed: true,
  score: 88,
  recognizeScore: 80,
  writeScore: 80,
  dueInDays: 5,
  charge: 60,
  ...overrides
})

describe('word ring', () => {
  it('fills the ring with the remaining charge', () => {
    expect(ringStyle(word())).toContain('conic-gradient(var(--appx-success, #4f7a4a) 60%')
    expect(ringStyle(word({ charge: null }))).toContain(' 100%')
  })

  it('turns the whole ring red when the word is due, without touching the score', () => {
    const due = word({ dueInDays: 0, charge: 0 })
    expect(isWordDue(due)).toBe(true)
    expect(ringStyle(due)).toContain('--appx-danger')
    expect(scoreFormula(due)).toBe('认读 80 + 拼写 8 = 88')
  })

  it('leaves unpracticed words to the empty style', () => {
    const fresh = word({ scorePracticed: false, dueInDays: null, charge: null })
    expect(isWordDue(fresh)).toBe(false)
    expect(ringStyle(fresh)).toBe('')
    expect(scoreFormula(fresh)).toBe('还没练过')
  })

  it('says when spelling has not been done yet', () => {
    expect(scoreFormula(word({ score: 70, recognizeScore: 70, writeScore: 0 })))
      .toBe('认读 70 + 拼写 0 = 70（拼写还没练对）')
  })
})
