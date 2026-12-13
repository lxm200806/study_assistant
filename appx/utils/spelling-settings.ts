import { getStored, setStored } from '@/platform/storage'

const SOUND_KEY = 'spelling-auto-sound'
const ENGLISH_KEY = 'spelling-english-meaning'

function isOn(raw: unknown): boolean {
  return !(raw === '0' || raw === 0 || raw === false)
}

export function loadSpellingSoundEnabled(): boolean {
  return isOn(getStored<unknown>(SOUND_KEY))
}

export function saveSpellingSoundEnabled(value: boolean): void {
  setStored(SOUND_KEY, value ? '1' : '0')
}

/** 是否显示英文解释。没存过时默认显示。 */
export function loadSpellingEnglishEnabled(): boolean {
  return isOn(getStored<unknown>(ENGLISH_KEY))
}

export function saveSpellingEnglishEnabled(value: boolean): void {
  setStored(ENGLISH_KEY, value ? '1' : '0')
}
