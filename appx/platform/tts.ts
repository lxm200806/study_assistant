import {
  resolveExampleAudioUrl,
  resolveWordAudioUrl
} from '@/platform/audioAssets'

let activeAudio: any = null
let generation = 0
let unlocked = false
const SILENT_WAV =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA'

export function isTtsSupported(): boolean {
  return typeof uni !== 'undefined' && typeof uni.createInnerAudioContext === 'function'
}

/** H5 需要在用户手势里解锁音频；小程序直接播放。 */
export async function unlockTtsPlayback(): Promise<void> {
  if (unlocked) return
  if (typeof Audio === 'undefined') {
    unlocked = true
    return
  }
  try {
    const audio = new Audio(SILENT_WAV)
    audio.volume = 0.01
    await audio.play()
    unlocked = true
  } catch (_) {
    // 下次点击「听」时仍会尝试
  }
}

export function stopTts(): void {
  generation += 1
  if (activeAudio != null) {
    try {
      activeAudio.stop()
      activeAudio.destroy()
    } catch (_) {
      // ignore
    }
    activeAudio = null
  }
}

function playTtsUrl(url: string, token: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (token !== generation) {
      resolve()
      return
    }

    const audio = uni.createInnerAudioContext()
    activeAudio = audio
    audio.src = url

    let settled = false
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      if (error != null) reject(error)
      else resolve()
      if (activeAudio === audio) activeAudio = null
      try {
        audio.destroy()
      } catch (_) {
        // ignore
      }
    }

    audio.onEnded(() => {
      if (token === generation) finish()
    })
    audio.onError(() => {
      if (token === generation) finish(new Error('发音播放失败'))
    })
    audio.onStop(() => {
      if (token === generation) finish()
    })
    try {
      audio.play()
    } catch (error) {
      finish(error instanceof Error ? error : new Error('发音播放失败'))
    }
  })
}

export async function speakTts(text: string, accent: 'us' | 'uk' = 'us'): Promise<void> {
  stopTts()
  if (text.trim().length === 0) return
  if (!isTtsSupported()) throw new Error('当前环境不支持发音')

  const token = ++generation

  // 只查 audio/us-female 的索引直连 NAS；没有预渲染音频就不播放，不再走 /api/tts 兜底。
  let directUrl: string | null = null
  try {
    directUrl = await resolveWordAudioUrl(text, accent)
    if (directUrl == null) {
      directUrl = await resolveExampleAudioUrl(text, accent)
    }
  } catch {
    directUrl = null
  }
  if (token !== generation) return

  if (directUrl == null) {
    console.warn('[tts] audio not found on NAS, skip playback:', text)
    return
  }

  try {
    await playTtsUrl(directUrl, token)
  } catch {
    if (token !== generation) return
    console.warn('[tts] audio playback failed, skip:', text)
  }
}
