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

import { getWordAudioPath, resolveWordAudioTarget } from './tts.service'
import {
  buildExampleAssetRelativePath,
  buildWordAssetRelativePath,
  prepareAssetText
} from './audio-assets'
import { synthesizeLocalAudio } from './tts-local'
import { sanitizeForTts } from '../utils/tts-text'

let cacheDir = ''
let assetDir = ''

beforeEach(async () => {
  vi.unstubAllEnvs()
  vi.mocked(synthesizeLocalAudio).mockClear()
  cacheDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'sa-tts-'))
  assetDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'sa-assets-'))
  vi.stubEnv('TTS_PROVIDER', 'local')
  vi.stubEnv('TTS_ASSET_DIR', assetDir)
  vi.stubEnv('TTS_ASSET_LIBRARY', 'on')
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
  await fs.promises.rm(assetDir, { recursive: true, force: true })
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

  it('uses the UK local voice and cache when no UK asset profile exists', async () => {
    const filePath = await getWordAudioPath('apple', 'uk', 'female')

    expect(filePath).toBe(
      path.join(cacheDir, 'apple.uk.local.kokoro-bf_emma.mp3')
    )
    expect(synthesizeLocalAudio).toHaveBeenCalledWith('apple', 'bf_emma')
  })

  it('resolves the cache target without touching the disk', () => {
    const target = resolveWordAudioTarget('Apple', 'us', 'female')

    expect(target).not.toBeNull()
    expect(target?.text).toBe('Apple')
    expect(target?.filePath).toBe(
      path.join(cacheDir, 'apple.local.kokoro-af_heart.mp3')
    )
    expect(fs.existsSync(target!.filePath)).toBe(false)
    expect(synthesizeLocalAudio).not.toHaveBeenCalled()

    expect(resolveWordAudioTarget('a')).toBeNull()
  })

  it('prefers a pre-rendered word asset over synthesis', async () => {
    const filePath = path.join(
      assetDir,
      'kokoro-us-female-af_heart',
      buildWordAssetRelativePath('apple')
    )
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true })
    await fs.promises.writeFile(filePath, Buffer.alloc(400, 1))

    const result = await getWordAudioPath('apple', 'us', 'female')

    expect(result).toBe(filePath)
    expect(synthesizeLocalAudio).not.toHaveBeenCalled()
  })

  it('serves long example assets beyond the cache 120-char limit', async () => {
    const sentence =
      'The quick brown fox jumps over the lazy dog while the children watch from the garden and laugh at the silly game they invented together after school.'
    const prepared = prepareAssetText(sentence, 'example')
    expect(prepared).not.toBeNull()

    const filePath = path.join(
      assetDir,
      'kokoro-us-female-af_heart',
      buildExampleAssetRelativePath(prepared!.key)
    )
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true })
    await fs.promises.writeFile(filePath, Buffer.alloc(400, 1))

    const result = await getWordAudioPath(prepared!.display, 'us', 'female')

    expect(result).toBe(filePath)
    expect(synthesizeLocalAudio).not.toHaveBeenCalled()
  })

  it('ignores assets when the library is disabled', async () => {
    vi.stubEnv('TTS_ASSET_LIBRARY', 'off')
    const filePath = path.join(
      assetDir,
      'kokoro-us-female-af_heart',
      buildWordAssetRelativePath('apple')
    )
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true })
    await fs.promises.writeFile(filePath, Buffer.alloc(400, 1))

    const result = await getWordAudioPath('apple', 'us', 'female')

    expect(result).toBe(path.join(cacheDir, 'apple.local.kokoro-af_heart.mp3'))
    expect(synthesizeLocalAudio).toHaveBeenCalledTimes(1)
  })

  it('uses the profile voice for cache paths and synthesis', async () => {
    vi.stubEnv('TTS_LOCAL_VOICE_US_FEMALE', 'af_bella')

    const target = resolveWordAudioTarget('apple', 'us', 'female')
    expect(target?.filePath).toBe(
      path.join(cacheDir, 'apple.local.kokoro-af_heart.mp3')
    )

    await getWordAudioPath('apple', 'us', 'female')
    expect(synthesizeLocalAudio).toHaveBeenCalledWith('apple', 'af_heart')
  })

  it('keeps full example sentences in the cache/synthesis path', async () => {
    const sentence =
      'The quick brown fox jumps over the lazy dog while the children watch from the garden and laugh at the silly game they invented after school.'
    const expected = sanitizeForTts(sentence, 200)
    expect(expected.length).toBeGreaterThan(120)
    expect(expected.length).toBeLessThanOrEqual(200)

    await getWordAudioPath(sentence, 'us', 'female')

    expect(synthesizeLocalAudio).toHaveBeenCalledWith(expected, 'af_heart')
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
