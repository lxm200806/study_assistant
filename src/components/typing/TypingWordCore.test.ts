import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import TypingWordCore from './TypingWordCore.vue'
import { WordPracticeType } from '@/typing-engine/types'

vi.mock('@/platform/runtime', () => ({
  isBrowserH5: () => true
}))

vi.mock('@/typing-engine/sounds', () => ({
  playTypingBeep: vi.fn(),
  playTypingCorrect: vi.fn(),
  playTypingKeyboard: vi.fn(),
  unlockTypingAudio: vi.fn()
}))

function typeKeys(keys: string) {
  for (const key of keys) {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        code: `Key${key.toUpperCase()}`,
        bubbles: true
      })
    )
  }
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('TypingWordCore wrong characters', () => {
  it('renders the extra t red after eighteen in self test', async () => {
    const wrapper = mount(TypingWordCore, {
      props: {
        target: 'eighteen',
        practiceType: WordPracticeType.Spell,
        isWordMasked: true,
        active: true,
        keySound: false
      }
    })

    typeKeys('eightt')
    await nextTick()

    const wrong = wrapper.findAll('.wrong-char')
    expect(wrong.map(item => item.text())).toContain('t')
    wrapper.unmount()
  })

  it('renders the extra t red after eighteen in follow mode', async () => {
    const wrapper = mount(TypingWordCore, {
      props: {
        target: 'eighteen',
        practiceType: WordPracticeType.FollowWrite,
        isWordMasked: false,
        active: true,
        keySound: false
      }
    })

    typeKeys('eightt')
    await nextTick()

    const wrong = wrapper.findAll('.wrong-char')
    expect(wrong.map(item => item.text())).toContain('t')
    wrapper.unmount()
  })

  it('renders the extra t red after nineteen in follow mode', async () => {
    const wrapper = mount(TypingWordCore, {
      props: {
        target: 'nineteen',
        practiceType: WordPracticeType.FollowWrite,
        isWordMasked: false,
        active: true,
        keySound: false
      }
    })

    typeKeys('ninett')
    await nextTick()

    const wrong = wrapper.findAll('.wrong-char')
    expect(wrong.map(item => item.text())).toContain('t')
    wrapper.unmount()
  })

  it('reports corrected typos in the complete payload', async () => {
    vi.useFakeTimers()
    try {
      const wrapper = mount(TypingWordCore, {
        props: {
          target: 'cat',
          practiceType: WordPracticeType.FollowWrite,
          isWordMasked: false,
          active: true,
          keySound: false
        }
      })

      typeKeys('cx')
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', bubbles: true })
      )
      typeKeys('at')
      vi.advanceTimersByTime(500)
      await nextTick()

      const payloads = wrapper.emitted('complete') as Array<
        [{ typed: string; correct: boolean; typos: number }]
      >
      expect(payloads?.at(-1)?.[0]).toMatchObject({
        typed: 'cat',
        correct: true,
        typos: 1
      })
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})
