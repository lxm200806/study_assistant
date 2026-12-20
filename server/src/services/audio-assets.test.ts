import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ASSET_EXAMPLE_MAX_CHARS,
  audioV1Root,
  buildExampleAssetRelativePath,
  buildWordAssetRelativePath,
  findPreRenderedAudio,
  getExternalAudioUrl,
  prepareAssetText,
  profileForAccentGender
} from './audio-assets'

const PROFILE_ID = 'kokoro-us-female-af_heart'
const BASE_URL = 'http://nas.local:18090/static/audio'
const V1_PREFIX = 'us-female'

let assetDir = ''
let v1Dir = ''

beforeEach(async () => {
  vi.unstubAllEnvs()
  assetDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'sa-audio-assets-'))
  v1Dir = path.join(assetDir, 'audio', 'us-female')
  vi.stubEnv('TTS_ASSET_DIR', assetDir)
  vi.stubEnv('TTS_ASSET_V1_DIR', v1Dir)
  vi.stubEnv('TTS_ASSET_LIBRARY', 'on')
  vi.stubEnv('TTS_ASSET_BASE_URL', `${BASE_URL}/`)
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await fs.promises.rm(assetDir, { recursive: true, force: true })
})

function v1WordRelative(word: string): string {
  return `word/${prepareAssetText(word, 'word')!.key}.mp3`
}

function exampleRelative(text: string): string {
  return buildExampleAssetRelativePath(prepareAssetText(text, 'example')!.key)
}

function writeV1Manifest(files: string[]): void {
  fs.mkdirSync(v1Dir, { recursive: true })
  fs.writeFileSync(
    path.join(v1Dir, 'manifest.json'),
    JSON.stringify({ version: 1, files: files.map(file => ({ file })) })
  )
}

function writeV1Audio(relative: string): string {
  const fullPath = path.join(v1Dir, relative)
  fs.mkdirSync(path.dirname(fullPath), { recursive: true })
  fs.writeFileSync(fullPath, Buffer.alloc(512, 1))
  return fullPath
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

describe('legacy generator asset paths', () => {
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
    const second = buildExampleAssetRelativePath('I saw a cat in the garden.')
    expect(first).toBe(buildExampleAssetRelativePath('i   saw a cat.'))
    expect(first).toMatch(/^examples\/[0-9a-f]{2}\/[0-9a-f]{32}\.mp3$/)
    expect(second).not.toBe(first)
  })
})

describe('audioV1Root', () => {
  it('uses the configured v1 directory', () => {
    expect(audioV1Root()).toBe(path.resolve(v1Dir))
  })
})

describe('findPreRenderedAudio', () => {
  it('only matches the configured accent/gender profile', () => {
    expect(profileForAccentGender('us', 'female')?.id).toBe(PROFILE_ID)
    expect(profileForAccentGender('uk', 'female')).toBeUndefined()
    expect(profileForAccentGender('us', 'male')).toBeUndefined()
    expect(profileForAccentGender('uk', 'male')).toBeUndefined()
  })

  it('finds word and example assets in audio/us-female', () => {
    const wordPath = writeV1Audio(v1WordRelative('a box of'))
    const examplePath = writeV1Audio(exampleRelative('I saw a cat in the garden.'))

    expect(findPreRenderedAudio('A Box Of', 'us', 'female')).toBe(wordPath)
    expect(findPreRenderedAudio('I saw a cat in the garden.', 'us', 'female')).toBe(examplePath)
  })

  it('falls through for unconfigured accents, disabled library and missing files', () => {
    writeV1Audio(v1WordRelative('apple'))

    expect(findPreRenderedAudio('apple', 'uk', 'male')).toBeNull()

    vi.stubEnv('TTS_ASSET_LIBRARY', 'off')
    expect(findPreRenderedAudio('apple', 'us', 'female')).toBeNull()

    vi.stubEnv('TTS_ASSET_LIBRARY', 'on')
    expect(findPreRenderedAudio('banana', 'us', 'female')).toBeNull()
  })
})

describe('getExternalAudioUrl', () => {
  it('returns the NAS URL for a word in the manifest', () => {
    const file = v1WordRelative('they')
    writeV1Manifest([file])

    expect(getExternalAudioUrl('they', 'us', 'female')).toBe(
      `${BASE_URL}/${V1_PREFIX}/${file}`
    )
  })

  it('encodes spaces in word filenames', () => {
    const file = v1WordRelative('a box of')
    writeV1Manifest([file])

    expect(getExternalAudioUrl('A Box Of', 'us', 'female')).toBe(
      `${BASE_URL}/${V1_PREFIX}/word/a%20box%20of.mp3`
    )
  })

  it('returns the NAS URL for an example in the manifest', () => {
    const text = 'The kingdom has a kind queen.'
    const file = exampleRelative(text)
    writeV1Manifest([file])

    expect(getExternalAudioUrl(text, 'us', 'female')).toBe(
      `${BASE_URL}/${V1_PREFIX}/${file}`
    )
  })

  it('finds example files listed in examples-index when manifest omits them', () => {
    const text = 'The kingdom has a kind queen.'
    const file = exampleRelative(text)
    writeV1Manifest([])
    const indexDir = path.join(v1Dir, 'examples-index')
    fs.mkdirSync(indexDir, { recursive: true })
    fs.writeFileSync(
      path.join(indexDir, 'bucket-00.json'),
      JSON.stringify({ version: 1, entries: { [text.toLowerCase()]: file } })
    )

    expect(getExternalAudioUrl(text, 'us', 'female')).toBe(
      `${BASE_URL}/${V1_PREFIX}/${file}`
    )
  })

  it('falls back to the local file when the manifest is missing', () => {
    const file = v1WordRelative('they')
    writeV1Audio(file)

    expect(getExternalAudioUrl('they', 'us', 'female')).toBe(
      `${BASE_URL}/${V1_PREFIX}/${file}`
    )
  })

  it('returns null when the text is not in the library', () => {
    const file = v1WordRelative('they')
    writeV1Manifest([file])

    expect(getExternalAudioUrl('apple', 'us', 'female')).toBeNull()
  })

  it('returns null when no external base is configured', () => {
    vi.stubEnv('TTS_ASSET_BASE_URL', '')
    const file = v1WordRelative('they')
    writeV1Manifest([file])

    expect(getExternalAudioUrl('they', 'us', 'female')).toBeNull()
  })

  it('returns null when the accent/gender has no profile', () => {
    const file = v1WordRelative('they')
    writeV1Manifest([file])

    expect(getExternalAudioUrl('they', 'uk', 'male')).toBeNull()
  })
})
