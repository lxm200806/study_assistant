import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ASSET_EXAMPLE_MAX_CHARS,
  buildExampleAssetRelativePath,
  buildWordAssetRelativePath,
  findPreRenderedAudio,
  prepareAssetText,
  profileForAccentGender
} from './audio-assets'

let assetDir = ''

beforeEach(async () => {
  vi.unstubAllEnvs()
  assetDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'sa-audio-assets-'))
  vi.stubEnv('TTS_ASSET_DIR', assetDir)
  vi.stubEnv('TTS_ASSET_LIBRARY', 'on')
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await fs.promises.rm(assetDir, { recursive: true, force: true })
})

describe('prepareAssetText', () => {
  it('normalizes lookup keys while keeping display text', () => {
    expect(prepareAssetText('  A   Box Of ', 'word')).toEqual({
      display: 'A Box Of',
      key: 'a box of'
    })
    expect(prepareAssetText('driver’s licence', 'word')).toEqual({
      display: "driver's licence",
      key: "driver's licence"
    })
  })

  it('rejects unpronounceable text', () => {
    expect(prepareAssetText('a', 'word')).toBeNull()
    expect(prepareAssetText('café', 'word')).toBeNull()
  })

  it('caps example text at the /api/tts limit', () => {
    const prepared = prepareAssetText('word '.repeat(100), 'example')
    expect(prepared).not.toBeNull()
    expect(prepared!.display.length).toBeLessThanOrEqual(ASSET_EXAMPLE_MAX_CHARS)
  })
})

describe('asset paths', () => {
  it('builds readable word paths', () => {
    expect(buildWordAssetRelativePath('a box of')).toBe('words/a/a_box_of.mp3')
    expect(buildWordAssetRelativePath("o'clock")).toBe("words/o/o'clock.mp3")
    expect(buildWordAssetRelativePath('3d')).toBe('words/_/3d.mp3')
  })

  it('adds a short hash only when the readable slug is lossy', () => {
    const first = buildWordAssetRelativePath('cheque/check')
    const second = buildWordAssetRelativePath('cheque/check')
    expect(first).toBe(second)
    expect(first).toMatch(/^words\/c\/cheque_check--[0-9a-f]{8}\.mp3$/)
  })

  it('builds deterministic hashed example paths', () => {
    const first = buildExampleAssetRelativePath('I saw a cat.')
    const second = buildExampleAssetRelativePath('i   saw a cat.')
    expect(first).toBe(second)
    expect(first).toMatch(/^examples\/[0-9a-f]{2}\/[0-9a-f]{32}\.mp3$/)
  })
})

describe('findPreRenderedAudio', () => {
  const profileId = 'kokoro-us-female-af_heart'

  function writeAsset(relativePath: string): string {
    const filePath = path.join(assetDir, profileId, relativePath)
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, Buffer.alloc(400, 1))
    return filePath
  }

  it('only matches the configured accent/gender profile', () => {
    expect(profileForAccentGender('us', 'female')?.id).toBe(profileId)
    expect(profileForAccentGender('uk', 'female')).toBeUndefined()
    expect(profileForAccentGender('us', 'male')).toBeUndefined()
    expect(profileForAccentGender('uk', 'male')).toBeUndefined()
  })

  it('finds word and example assets', () => {
    const wordPath = writeAsset(buildWordAssetRelativePath('a box of'))
    const examplePath = writeAsset(
      buildExampleAssetRelativePath('I saw a cat in the garden.')
    )

    expect(findPreRenderedAudio('A Box Of', 'us', 'female')).toBe(wordPath)
    expect(
      findPreRenderedAudio('I saw a cat in the garden.', 'us', 'female')
    ).toBe(examplePath)
  })

  it('falls through for unconfigured accents, disabled library and missing files', () => {
    writeAsset(buildWordAssetRelativePath('apple'))

    expect(findPreRenderedAudio('apple', 'uk', 'male')).toBeNull()

    vi.stubEnv('TTS_ASSET_LIBRARY', 'off')
    expect(findPreRenderedAudio('apple', 'us', 'female')).toBeNull()

    vi.stubEnv('TTS_ASSET_LIBRARY', 'on')
    expect(findPreRenderedAudio('banana', 'us', 'female')).toBeNull()
  })
})
