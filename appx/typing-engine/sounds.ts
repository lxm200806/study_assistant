import { isBrowserH5 } from '@/platform/runtime'

const KEY_SRC = '/static/sound/key-sounds/laptop-key.mp3'
const BEEP_SRC = '/static/sound/beep.wav'
const CORRECT_SRC = '/static/sound/correct.wav'

function play(src: string): void {
  if (!isBrowserH5() || typeof Audio === 'undefined') return
  const audio = new Audio(src)
  audio.play().catch(() => {})
}

export function unlockTypingAudio(): void {}

export function playTypingKeyboard(): void {
  play(KEY_SRC)
}

export function playTypingBeep(): void {
  play(BEEP_SRC)
}

export function playTypingCorrect(): void {
  play(CORRECT_SRC)
}
