import { getStored, setStored } from '@/platform/storage'

/** 认读练习的本地设置。目前只有音效开关，后续可在这里扩展显示项/题型。 */
const SOUND_KEY = 'recognition-auto-sound'

export function loadRecognitionSoundEnabled(): boolean {
  const raw = getStored<unknown>(SOUND_KEY)
  return !(raw === '0' || raw === 0 || raw === false)
}

export function saveRecognitionSoundEnabled(value: boolean): void {
  setStored(SOUND_KEY, value ? '1' : '0')
}
