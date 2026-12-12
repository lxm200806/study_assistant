import { getStored, setStored } from '@/platform/storage'

/** 认读练习的本地设置。 */
const SOUND_KEY = 'recognition-auto-sound'
const EXAMPLE_ZH_KEY = 'recognition-example-zh'

export function loadRecognitionSoundEnabled(): boolean {
  const raw = getStored<unknown>(SOUND_KEY)
  return !(raw === '0' || raw === 0 || raw === false)
}

export function saveRecognitionSoundEnabled(value: boolean): void {
  setStored(SOUND_KEY, value ? '1' : '0')
}

/** 例句下面是否显示中文。没存过时默认显示。 */
export function loadRecognitionExampleZhEnabled(): boolean {
  const raw = getStored<unknown>(EXAMPLE_ZH_KEY)
  return !(raw === '0' || raw === 0 || raw === false)
}

export function saveRecognitionExampleZhEnabled(value: boolean): void {
  setStored(EXAMPLE_ZH_KEY, value ? '1' : '0')
}
