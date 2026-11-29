import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  fallbackToEdgeEnabled,
  getLocalBackend,
  getTtsProvider,
  localCacheSuffix,
  localVoiceForAccent,
  synthesizeLocalAudio
} from './tts-local'

beforeEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.stubEnv('TTS_PROVIDER', 'local')
  vi.stubEnv('TTS_LOCAL_BACKEND', 'kokoro')
  vi.stubEnv('TTS_SERVICE_URL', 'http://tts.test:8020')
  vi.stubEnv('TTS_SERVICE_TOKEN', '')
  vi.stubEnv('TTS_LOCAL_TIMEOUT_MS', '')
  vi.stubEnv('TTS_LOCAL_SPEED', '')
  vi.stubEnv('TTS_LOCAL_LANGUAGE', '')
  vi.stubEnv('TTS_FALLBACK_TO_EDGE', '')
  vi.stubEnv('TTS_LOCAL_VOICE', '')
  vi.stubEnv('TTS_LOCAL_VOICE_US_FEMALE', '')
  vi.stubEnv('TTS_LOCAL_VOICE_US_MALE', '')
  vi.stubEnv('TTS_LOCAL_VOICE_UK_FEMALE', '')
  vi.stubEnv('TTS_LOCAL_VOICE_UK_MALE', '')
  vi.stubEnv('TTS_LOCAL_CACHE_TAG', '')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('provider configuration', () => {
  it('defaults to edge when TTS_PROVIDER is empty', () => {
    vi.stubEnv('TTS_PROVIDER', '')
    expect(getTtsProvider()).toBe('edge')
  })

  it('accepts local and rejects unknown providers', () => {
    expect(getTtsProvider()).toBe('local')
    vi.stubEnv('TTS_PROVIDER', 'aliyun')
    expect(() => getTtsProvider()).toThrow('TTS_PROVIDER_NOT_CONFIGURED')
  })

  it('maps local backends and rejects unknown values', () => {
    expect(getLocalBackend()).toBe('kokoro')
    vi.stubEnv('TTS_LOCAL_BACKEND', 'qwen3')
    expect(getLocalBackend()).toBe('qwen3')
    vi.stubEnv('TTS_LOCAL_BACKEND', 'unknown')
    expect(() => getLocalBackend()).toThrow('TTS_LOCAL_BACKEND_NOT_CONFIGURED')
  })

  it('reads the edge fallback flag', () => {
    expect(fallbackToEdgeEnabled()).toBe(false)
    vi.stubEnv('TTS_FALLBACK_TO_EDGE', 'true')
    expect(fallbackToEdgeEnabled()).toBe(true)
  })
})

describe('voice mapping', () => {
  it('returns Kokoro voices per accent/gender', () => {
    expect(localVoiceForAccent('us', 'female')).toBe('af_heart')
    expect(localVoiceForAccent('us', 'male')).toBe('am_michael')
    expect(localVoiceForAccent('uk', 'female')).toBe('bf_emma')
    expect(localVoiceForAccent('uk', 'male')).toBe('bm_george')
  })

  it('returns Qwen3 preset speakers when backend is qwen3', () => {
    vi.stubEnv('TTS_LOCAL_BACKEND', 'qwen3')
    expect(localVoiceForAccent('us', 'female')).toBe('Serena')
    expect(localVoiceForAccent('us', 'male')).toBe('Ryan')
    expect(localVoiceForAccent('uk', 'male')).toBe('Ryan')
  })

  it('prefers per-direction overrides, then the shared override', () => {
    vi.stubEnv('TTS_LOCAL_VOICE', 'shared')
    expect(localVoiceForAccent('us', 'female')).toBe('shared')
    vi.stubEnv('TTS_LOCAL_VOICE_US_FEMALE', 'af_bella')
    expect(localVoiceForAccent('us', 'female')).toBe('af_bella')
  })

  it('builds a provider-specific cache suffix', () => {
    expect(localCacheSuffix('us', 'female', 'af_heart')).toBe(
      '.local.kokoro-af_heart.mp3'
    )
    expect(localCacheSuffix('uk', 'male', 'bm_george')).toBe(
      '.uk.male.local.kokoro-bm_george.mp3'
    )
    vi.stubEnv('TTS_LOCAL_CACHE_TAG', 'v2')
    expect(localCacheSuffix('us', 'female', 'af_heart')).toBe(
      '.local.kokoro-af_heart-v2.mp3'
    )
  })
})

describe('synthesizeLocalAudio', () => {
  function audioResponse(
    body = Buffer.alloc(300, 1),
    init: ResponseInit = { status: 200, headers: { 'Content-Type': 'audio/mpeg' } }
  ) {
    return new Response(body, init)
  }

  it('posts an OpenAI-style request and returns the audio bytes', async () => {
    const payload = Buffer.alloc(512, 7)
    const fetchMock = vi.fn(async () => audioResponse(payload))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('TTS_LOCAL_SPEED', '0.95')
    vi.stubEnv('TTS_LOCAL_LANGUAGE', 'English')

    const result = await synthesizeLocalAudio('apple', 'af_heart')

    expect(result.equals(payload)).toBe(true)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('http://tts.test:8020/v1/audio/speech')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toMatchObject({
      input: 'apple',
      voice: 'af_heart',
      response_format: 'mp3',
      speed: 0.95,
      language: 'English'
    })
  })

  it('sends a bearer token when configured', async () => {
    const fetchMock = vi.fn(async () => audioResponse())
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('TTS_SERVICE_TOKEN', 'secret')

    await synthesizeLocalAudio('apple', 'af_heart')

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer secret'
    )
  })

  it('collapses HTTP errors, bad content types and empty payloads to a 422-friendly error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => audioResponse(Buffer.from('nope'), { status: 500 }))
    )
    await expect(synthesizeLocalAudio('apple', 'af_heart')).rejects.toThrow(
      'TTS_SYNTHESIS_FAILED'
    )

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => audioResponse(Buffer.alloc(300, 1), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      }))
    )
    await expect(synthesizeLocalAudio('apple', 'af_heart')).rejects.toThrow(
      'TTS_SYNTHESIS_FAILED'
    )

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => audioResponse(Buffer.alloc(10, 1)))
    )
    await expect(synthesizeLocalAudio('apple', 'af_heart')).rejects.toThrow(
      'TTS_SYNTHESIS_FAILED'
    )
  })

  it('collapses network errors to TTS_SYNTHESIS_FAILED', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED')
      })
    )

    await expect(synthesizeLocalAudio('apple', 'af_heart')).rejects.toThrow(
      'TTS_SYNTHESIS_FAILED'
    )
  })
})
