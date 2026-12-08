import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ASSET_EXAMPLE_MAX_CHARS,
  buildExampleAssetRelativePath,
  buildWordAssetRelativePath,
  findPreRenderedAudio,
  getExternalAudioUrl,
  prepareAssetText,
  profileForAccentGender
} from './audio-assets'

const PROFILE_ID = 'kokoro-us-female-af_heart'
const BASE_URL = 'http://nas.local:18090/static/audio'

let assetDir = ''
let profileDir = ''

beforeEach(async () => {
  vi.unstubAllEnvs()
  assetDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'sa-audio-assets-'))
  profileDir = path.join(assetDir, PROFILE_ID)
  vi.stubEnv('TTS_ASSET_DIR', assetDir)
  vi.stubEnv('TTS_ASSET_LIBRARY', 'on')
  vi.stubEnv('TTS_ASSET_BASE_URL', `${BASE_URL}/`)
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await fs.promises.rm(assetDir, { recursive: true, force: true })
})

function wordPath(word: string): string {
  return buildWordAssetRelativePath(prepareAssetText(word, 'word')!.key)
}

function examplePath(text: string): string {
  return buildExampleAssetRelativePath(prepareAssetText(text, 'example')!.key)
}

function writeManifest(files: {
  words?: Record<string, { file: string }>
  examples?: Record<string, { file: string; text?: string }>
}): void {
  fs.mkdirSync(profileDir, { recursive: true })
  fs.writeFileSync(
    path.join(profileDir, 'manifest.json'),
    JSON.stringify({ version: 1, words: files.words || {}, examples: files.examples || {} })
  )
}

function writeAudio(relative: string): void {
  const fullPath = path.join(profileDir, relative)
  fs.mkdirSync(path.dirname(fullPath), { recursive: true })
  fs.writeFileSync(fullPath, Buffer.alloc(512, 1))
}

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

describe('getExternalAudioUrl', () => {
  it('returns the NAS URL for a word in the manifest', () => {
    const file = wordPath('they')
    writeManifest({ words: { they: { file } } })

    expect(getExternalAudioUrl('they', 'us', 'female')).toBe(
      `${BASE_URL}/${PROFILE_ID}/${file}`
    )
  })

  it('returns the NAS URL for an example in the manifest', () => {
    const text = 'The kingdom has a kind queen.'
    const file = examplePath(text)
    writeManifest({ examples: { hash: { file, text } } })

    expect(getExternalAudioUrl(text, 'us', 'female')).toBe(
      `${BASE_URL}/${PROFILE_ID}/${file}`
    )
  })

  it('falls back to the local file when the manifest is missing', () => {
    const file = wordPath('they')
    writeAudio(file)

    expect(getExternalAudioUrl('they', 'us', 'female')).toBe(
      `${BASE_URL}/${PROFILE_ID}/${file}`
    )
  })

  it('returns null when the text is not in the library', () => {
    const file = wordPath('they')
    writeManifest({ words: { they: { file } } })

    expect(getExternalAudioUrl('apple', 'us', 'female')).toBeNull()
  })

  it('returns null when no external base is configured', () => {
    vi.stubEnv('TTS_ASSET_BASE_URL', '')
    const file = wordPath('they')
    writeManifest({ words: { they: { file } } })

    expect(getExternalAudioUrl('they', 'us', 'female')).toBeNull()
  })

  it('returns null when the accent/gender has no profile', () => {
    const file = wordPath('they')
    writeManifest({ words: { they: { file } } })

    expect(getExternalAudioUrl('they', 'uk', 'male')).toBeNull()
  })
})
