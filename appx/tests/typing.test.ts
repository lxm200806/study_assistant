import { describe, expect, it } from 'vitest'
import { isTypingMatch, normalizeTypingText, todayKey } from '@/utils/typing'

describe('appx typing normalization', () => {
  it('normalizes curly quotes and full-width punctuation', () => {
    expect(normalizeTypingText('don’t')).toBe("don't")
    expect(normalizeTypingText('“hello”，world。')).toBe('"hello",world.')
  })

  it('ignores case and extra spaces', () => {
    expect(isTypingMatch('  Apple   Pie ', 'apple pie')).toBe(true)
    expect(isTypingMatch('apple', 'apples')).toBe(false)
  })

  it('formats a local date key', () => {
    expect(todayKey(new Date(2026, 11, 6))).toBe('2026-12-06')
  })
})
