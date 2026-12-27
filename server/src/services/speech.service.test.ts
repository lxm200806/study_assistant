import { afterEach, describe, it, expect } from 'vitest'
import { computeSpeechScore, getPassThreshold, normalizeSpeechText } from './speech.service'

describe('normalizeSpeechText', () => {
  it('lowercases and strips punctuation', () => {
    expect(normalizeSpeechText('Hello, World!')).toBe('hello world')
  })
})

describe('computeSpeechScore', () => {
  it('scores exact match highly', () => {
    expect(computeSpeechScore('hello world', 'hello world')).toBeGreaterThanOrEqual(90)
  })

  it('scores partial overlap lower', () => {
    const score = computeSpeechScore('hello world', 'hello there')
    expect(score).toBeGreaterThan(30)
    expect(score).toBeLessThan(90)
  })

  it('returns zero for empty transcript', () => {
    expect(computeSpeechScore('hello', '')).toBe(0)
  })

  it('handles example sentences', () => {
    const ref = 'I am afraid of traffic'
    const trans = 'i am afraid of the traffic'
    expect(computeSpeechScore(ref, trans)).toBeGreaterThanOrEqual(85)
  })
})

describe('speech pass threshold', () => {
  const original = process.env.SPEECH_PASS_THRESHOLD
  afterEach(() => {
    if (original == null) delete process.env.SPEECH_PASS_THRESHOLD
    else process.env.SPEECH_PASS_THRESHOLD = original
  })

  it('falls back to 70 for invalid config and clamps to 0..100', () => {
    process.env.SPEECH_PASS_THRESHOLD = 'abc'
    expect(getPassThreshold()).toBe(70)
    process.env.SPEECH_PASS_THRESHOLD = '120'
    expect(getPassThreshold()).toBe(100)
    process.env.SPEECH_PASS_THRESHOLD = '-5'
    expect(getPassThreshold()).toBe(0)
    process.env.SPEECH_PASS_THRESHOLD = '55'
    expect(getPassThreshold()).toBe(55)
  })
})
