import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePracticeWordTyping } from './usePracticeWordTyping'
import { WordPracticeType } from './types'

const settings = {
  ignoreCase: true,
  repeatCount: 1,
  waitTimeForChangeWord: 420,
  spaceCooldownTime: 260,
  autoNextWord: false,
  inputWrongClear: false
}

function createTyping(
  overrides: { masked?: boolean; inputWrongClear?: boolean; target?: string } = {}
) {
  return usePracticeWordTyping({
    getTarget: () => overrides.target ?? 'sixteen',
    getPracticeType: () => WordPracticeType.Spell,
    getIsWordMasked: () => overrides.masked ?? true,
    getShowWordResult: () => false,
    getSettings: () => ({
      ...settings,
      inputWrongClear: overrides.inputWrongClear ?? false
    }),
    setShowWordResult: () => undefined,
    onComplete: () => undefined,
    onWrong: () => undefined,
    playBeep: () => undefined,
    playCorrect: () => undefined,
    playKeyboardAudio: () => undefined
  })
}

function type(typing: ReturnType<typeof createTyping>, text: string) {
  for (const key of text) {
    typing.typeCharacter({
      key,
      code: `Key${key.toUpperCase()}`,
      shiftKey: false
    })
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('practice word wrong character', () => {
  it('keeps the wrong character red until the next key (self test)', () => {
    const typing = createTyping({ masked: true })

    type(typing, 'sixtt')

    expect(typing.input.value).toBe('sixt')
    expect(typing.wrong.value).toBe('t')
    expect(typing.typoCount.value).toBe(1)

    vi.advanceTimersByTime(2_000)

    expect(typing.wrong.value).toBe('t')
    expect(typing.typoCount.value).toBe(1)
  })

  it('keeps wrong characters inside the input in follow mode', () => {
    const typing = createTyping({ masked: false })

    type(typing, 'sixtt')

    expect(typing.input.value).toBe('sixtt')
    expect(typing.wholeInputAttempt.value).toBe(true)
    expect(typing.inputCharacterStates.value[4]).toEqual({
      character: 't',
      isCorrect: false
    })
    expect(typing.typoCount.value).toBe(1)
  })

  it('marks the extra t wrong after eighteen (self and follow)', () => {
    const self = createTyping({ masked: true, target: 'eighteen' })
    type(self, 'eightt')
    expect(self.input.value).toBe('eight')
    expect(self.wrong.value).toBe('t')
    expect(self.typoCount.value).toBe(1)

    const follow = createTyping({ masked: false, target: 'eighteen' })
    type(follow, 'eightt')
    expect(follow.input.value).toBe('eightt')
    expect(follow.inputCharacterStates.value[5]).toEqual({
      character: 't',
      isCorrect: false
    })
    expect(follow.typoCount.value).toBe(1)
  })

  it('still auto-clears when inputWrongClear is enabled', () => {
    const typing = createTyping({ masked: true, inputWrongClear: true })

    type(typing, 'sixtt')
    expect(typing.wrong.value).toBe('t')

    vi.advanceTimersByTime(600)

    expect(typing.wrong.value).toBe('')
    expect(typing.input.value).toBe('')
  })
})
