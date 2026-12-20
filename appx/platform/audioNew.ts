import { getAssetBaseUrl, getAudioRoot } from '@/config/env'

export interface AudioClipRange {
  startMs?: number
  durationMs?: number
  onTimeUpdate?: (currentMs: number) => void
}

let activeAudio: any = null
let activeCancel: (() => void) | null = null
let generation = 0

function encodeRelativePath(relative: string): string {
  return relative
    .split('/')
    .map(part => encodeURIComponent(part))
    .join('/')
}

export function resolveNewAudioUrl(relativePath: string): string {
  const clean = String(relativePath ?? '').trim().replace(/^\/+/, '')
  if (!clean) return ''
  return `${getAssetBaseUrl()}/audio/${encodeRelativePath(getAudioRoot())}/${encodeRelativePath(clean)}`
}

export function isNewAudioSupported(): boolean {
  return typeof uni !== 'undefined' && typeof uni.createInnerAudioContext === 'function'
}

export function stopNewAudio(): void {
  generation += 1
  const cancel = activeCancel
  activeCancel = null
  if (cancel != null) cancel()
  if (activeAudio == null) return
  try {
    activeAudio.stop()
    activeAudio.destroy()
  } catch (_) {
    // ignore
  }
  activeAudio = null
}

/** 播放新音频包里的文件；可传入慢读音节的时间片段（毫秒）。 */
export function playNewAudio(relativePath: string, clip?: AudioClipRange): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (!isNewAudioSupported()) {
      reject(new Error('当前环境不支持发音'))
      return
    }
    const url = resolveNewAudioUrl(relativePath)
    if (!url) {
      reject(new Error('缺少音频文件'))
      return
    }
    stopNewAudio()
    const token = generation
    const audio = uni.createInnerAudioContext()
    activeAudio = audio

    const startMs = Math.max(0, Number(clip?.startMs || 0))
    const durationMs = Math.max(0, Number(clip?.durationMs || 0))
    const hasClip = startMs > 0 || durationMs > 0
    try {
      if (startMs > 0) audio.startTime = startMs / 1000
    } catch (_) {
      // ignore
    }
    audio.src = url

    let settled = false
    let seeked = startMs <= 0
    let timer: ReturnType<typeof setTimeout> | null = null
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      if (timer != null) clearTimeout(timer)
      if (activeAudio === audio) activeAudio = null
      if (activeCancel === cancel) activeCancel = null
      try {
        audio.stop()
        audio.destroy()
      } catch (_) {
        // ignore
      }
      if (error != null) reject(error)
      else resolve()
    }
    const cancel = () => finish()
    activeCancel = cancel

    if (hasClip && durationMs > 0) {
      timer = setTimeout(() => finish(), durationMs + 500)
    }
    audio.onPlay(() => {
      if (token !== generation) {
        finish()
        return
      }
      if (!seeked) {
        seeked = true
        try {
          audio.seek(startMs / 1000)
        } catch (_) {
          // ignore
        }
      }
    })
    audio.onTimeUpdate(() => {
      if (token !== generation || settled) return
      const currentMs = Number(audio.currentTime) * 1000
      clip?.onTimeUpdate?.(currentMs)
      if (hasClip && durationMs > 0 && currentMs >= startMs + durationMs) {
        finish()
      }
    })
    audio.onEnded(() => finish())
    audio.onStop(() => finish())
    audio.onError(() => finish(new Error('音频播放失败')))
    try {
      audio.play()
    } catch (error) {
      finish(error instanceof Error ? error : new Error('音频播放失败'))
    }
  })
}
