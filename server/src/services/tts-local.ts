import { cacheSuffix, type TtsAccent, type TtsGender } from './tts-accent'

export type TtsProvider = 'edge' | 'local'
export type LocalTtsBackend = 'kokoro' | 'qwen3'

const KOKORO_VOICES: Record<string, string> = {
  'us.female': 'af_heart',
  'us.male': 'am_michael',
  'uk.female': 'bf_emma',
  'uk.male': 'bm_george'
}

const QWEN3_VOICES: Record<string, string> = {
  'us.female': 'Serena',
  'us.male': 'Ryan',
  'uk.female': 'Serena',
  'uk.male': 'Ryan'
}

const DEFAULT_LOCAL_TIMEOUT_MS = 60_000

function env(name: string): string {
  return process.env[name]?.trim() || ''
}

export function getTtsProvider(): TtsProvider {
  const provider = env('TTS_PROVIDER').toLowerCase()
  if (!provider || provider === 'edge') return 'edge'
  if (provider === 'local') return 'local'
  throw new Error('TTS_PROVIDER_NOT_CONFIGURED')
}

export function getLocalBackend(): LocalTtsBackend {
  const backend = env('TTS_LOCAL_BACKEND').toLowerCase()
  if (!backend || backend === 'kokoro') return 'kokoro'
  if (backend === 'qwen3' || backend === 'qwen3_tts') return 'qwen3'
  throw new Error('TTS_LOCAL_BACKEND_NOT_CONFIGURED')
}

export function localVoiceForAccent(
  accent: TtsAccent,
  gender: TtsGender = 'female'
): string {
  const backend = getLocalBackend()
  const direction = `${accent}.${gender}`
  const override = env(`TTS_LOCAL_VOICE_${accent.toUpperCase()}_${gender.toUpperCase()}`)
  if (override) return override
  const shared = env('TTS_LOCAL_VOICE')
  if (shared) return shared
  return backend === 'qwen3' ? QWEN3_VOICES[direction] : KOKORO_VOICES[direction]
}

export function fallbackToEdgeEnabled(): boolean {
  return env('TTS_FALLBACK_TO_EDGE').toLowerCase() === 'true'
}

export function localCacheSuffix(
  accent: TtsAccent,
  gender: TtsGender,
  voice: string
): string {
  const tag = [
    getLocalBackend(),
    voice,
    env('TTS_LOCAL_CACHE_TAG')
  ]
    .filter(Boolean)
    .join('-')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
  return cacheSuffix(accent, gender).replace(/\.mp3$/, `.local.${tag}.mp3`)
}

function serviceUrl(): string {
  return (env('TTS_SERVICE_URL') || 'http://127.0.0.1:8020').replace(/\/+$/, '')
}

function timeoutMs(): number {
  const value = Number(env('TTS_LOCAL_TIMEOUT_MS'))
  return Number.isFinite(value) && value >= 1000 ? value : DEFAULT_LOCAL_TIMEOUT_MS
}

function localSpeed(): number {
  const value = Number(env('TTS_LOCAL_SPEED'))
  return Number.isFinite(value) && value > 0.1 && value <= 4 ? value : 1
}

/**
 * Calls the Python sidecar's OpenAI-style speech endpoint and returns MP3 bytes.
 * All failures collapse to TTS_SYNTHESIS_FAILED so the existing controller can
 * return its 422 contract.
 */
export async function synthesizeLocalAudio(text: string, voice: string): Promise<Buffer> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'audio/mpeg'
  }
  const token = env('TTS_SERVICE_TOKEN')
  if (token) headers.Authorization = `Bearer ${token}`

  let response: Response
  try {
    response = await fetch(`${serviceUrl()}/v1/audio/speech`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        input: text,
        voice,
        response_format: 'mp3',
        speed: localSpeed(),
        language: env('TTS_LOCAL_LANGUAGE') || undefined
      }),
      signal: AbortSignal.timeout(timeoutMs())
    })
  } catch (error) {
    console.error('[tts-local] request failed:', (error as Error).message)
    throw new Error('TTS_SYNTHESIS_FAILED')
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    console.error(
      `[tts-local] sidecar responded ${response.status}: ${detail.slice(0, 200)}`
    )
    throw new Error('TTS_SYNTHESIS_FAILED')
  }

  const contentType = response.headers.get('content-type') || ''
  if (!contentType.includes('audio/mpeg')) {
    console.error('[tts-local] unexpected content-type:', contentType)
    throw new Error('TTS_SYNTHESIS_FAILED')
  }

  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.length < 200) {
    console.error('[tts-local] empty audio payload')
    throw new Error('TTS_SYNTHESIS_FAILED')
  }
  return buffer
}
