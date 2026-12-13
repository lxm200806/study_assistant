import { describe, expect, it } from 'vitest'
import { buildSpellCards, noteSpellWordResult, spellAnswerCorrect, spellModesForScore } from '@/utils/typing-session'

describe('spell practice by score', () => {
  it('picks steps from the spelling score', () => {
    expect(spellModesForScore(95)).toEqual(['dictation'])
    expect(spellModesForScore(90)).toEqual(['dictation'])
    expect(spellModesForScore(85)).toEqual(['recall', 'dictation'])
    expect(spellModesForScore(80)).toEqual(['recall', 'dictation'])
    expect(spellModesForScore(70)).toEqual(['self', 'recall', 'dictation'])
    expect(spellModesForScore(60)).toEqual(['self', 'recall', 'dictation'])
    expect(spellModesForScore(59)).toEqual(['follow', 'self', 'recall', 'dictation'])
    expect(spellModesForScore(0)).toEqual(['follow', 'self', 'recall', 'dictation'])
  })

  it('counts one corrected typo as correct and a second typo as wrong', () => {
    expect(spellAnswerCorrect(true, 0)).toBe(true)
    expect(spellAnswerCorrect(true, 1)).toBe(true)
    expect(spellAnswerCorrect(true, 2)).toBe(false)
    expect(spellAnswerCorrect(false, 0)).toBe(false)
  })

  it('marks a word wrong when dictation fails and ignores follow after that', () => {
    const afterRecall = noteSpellWordResult(undefined, 'recall', true)
    const afterDictation = noteSpellWordResult(afterRecall, 'dictation', false)
    expect(afterDictation).toEqual({ correct: false, graded: true })
    expect(noteSpellWordResult(afterDictation, 'follow', true)).toEqual(afterDictation)
  })

  it('gives a low word follow and a high word dictation only', () => {
    const cards = buildSpellCards([{ score: 40 }, { score: 92 }], () => 0)
    expect(cards.map(card => `${card.wordIndex}:${card.mode}`)).toEqual([
      '0:follow',
      '0:self',
      '0:recall',
      '1:dictation',
      '0:dictation'
    ])
  })
})
