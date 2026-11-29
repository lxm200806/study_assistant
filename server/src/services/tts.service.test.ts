import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./tts-local', async importOriginal => {
  const actual = await importOriginal<typeof import('./tts-local')>()
  return {
    ...actual,
    synthesizeLocalAudio: vi.fn(async () => Buffer.alloc(400, 1))
  }
})

import { getWordAudioPath } from './tts.service'
import { synthesizeLocalAudio } from './tts-local'

let cacheDir = ''

beforeEach(async () => {
  vi.unstubAllEnvs()
  vi.mocked(synthesizeLocalAudio).mockClear()
  cacheDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'sa-tts-'))
  vi.stubEnv('TTS_PROVIDER', 'local')
  vi.stubEnv('TTS_LOCAL_BACKEND', 'kokoro')
  vi.stubEnv('TTS_LOCAL_VOICE', '')
  vi.stubEnv('TTS_LOCAL_VOICE_US_FEMALE', '')
  vi.stubEnv('TTS_LOCAL_VOICE_US_MALE', '')
  vi.stubEnv('TTS_LOCAL_VOICE_UK_FEMALE', '')
  vi.stubEnv('TTS_LOCAL_VOICE_UK_MALE', '')
  vi.stubEnv('TTS_LOCAL_CACHE_TAG', '')
  vi.stubEnv('TTS_CACHE_DIR', cacheDir)
  vi.stubEnv('TTS_CACHE_MAX_FILES', '')
  vi.stubEnv('TTS_FALLBACK_TO_EDGE', '')
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await fs.promises.rm(cacheDir, { recursive: true, force: true })
})

describe('local word cache', () => {
  it('writes a provider-specific file and reuses it on the next request', async () => {
    const first = await getWordAudioPath('apple', 'us', 'female')
    const second = await getWordAudioPath('apple', 'us', 'female')

    expect(first).toBe(path.join(cacheDir, 'apple.local.kokoro-af_heart.mp3'))
    expect(second).toBe(first)
    expect(fs.existsSync(first)).toBe(true)
    expect(synthesizeLocalAudio).toHaveBeenCalledTimes(1)
    expect(synthesizeLocalAudio).toHaveBeenCalledWith('apple', 'af_heart')
  })

  it('uses the accent/gender-specific voice in the cache name', async () => {
    const filePath = await getWordAudioPath('apple', 'uk', 'male')

    expect(filePath).toBe(
      path.join(cacheDir, 'apple.uk.male.local.kokoro-bm_george.mp3')
    )
    expect(synthesizeLocalAudio).toHaveBeenCalledWith('apple', 'bm_george')
  })

  it('regenerates on force', async () => {
    await getWordAudioPath('apple', 'us', 'female')
    await getWordAudioPath('apple', 'us', 'female', { force: true })

    expect(synthesizeLocalAudio).toHaveBeenCalledTimes(2)
  })

  it('maps synthesis failures to TTS_SYNTHESIS_FAILED', async () => {
    vi.mocked(synthesizeLocalAudio).mockRejectedValueOnce(
      new Error('TTS_SYNTHESIS_FAILED')
    )

    await expect(getWordAudioPath('apple', 'us', 'female')).rejects.toThrow(
      'TTS_SYNTHESIS_FAILED'
    )
  })
})
