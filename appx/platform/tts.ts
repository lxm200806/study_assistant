import { getApiBaseUrl } from '@/config/env'
import { getAuthToken } from '@/services/client'
import {
  resolveExampleAudioUrl,
  resolveWordAudioUrl
} from '@/platform/audioAssets'

let activeAudio: any = null
let generation = 0
let unlocked = false
const SILENT_WAV =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA'

export interface TtsUrlOptions {
  baseUrl?: string
  token?: string | null
  accent?: 'us' | 'uk'
}

/** /api/tts 统一走服务端资产库/缓存；音频元素不能带 header，所以 token 走 query。 */
export function buildTtsUrl(text: string, options: TtsUrlOptions = {}): string {
  const cleaned = text.trim().slice(0, 200)
  const baseUrl = (options.baseUrl ?? getApiBaseUrl()).replace(/\/+$/, '')
  const accent = options.accent ?? 'us'
  let url = `${baseUrl}/tts?word=${encodeURIComponent(cleaned)}`
  if (accent === 'uk') url += '&accent=uk'
  const token = options.token !== undefined ? options.token : getAuthToken()
  if (token != null && token.length > 0) url += `&token=${encodeURIComponent(token)}`
  return url
}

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

  // 单词/短词优先查 word-index；句子查按首字母分片的 examples-index。
  // 命中后都直连 NAS，完全绕过 API。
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

  if (directUrl != null) {
    try {
      await playTtsUrl(directUrl, token)
      return
    } catch {
      if (token !== generation) return
      // 直连失败（索引过期/文件缺失）：让 API 用 manifest 再解析一次。
      // API 只返回 302 或 404，不会补生成。
    }
  }

  // 索引未命中或直连失败：走 API 302（例句 hash 在服务端解析）。
  try {
    await playTtsUrl(buildTtsUrl(text, { accent }), token)
  } catch {
    if (token !== generation) return
    // NAS/API 没有音频：不播放，不在服务端补生成。
    console.warn('[tts] audio unavailable, skip playback:', text)
  }
}
