import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/platform/assets', () => ({ loadJsonAsset: vi.fn() }))

import { loadJsonAsset } from '@/platform/assets'
import { isWordAudioCandidate, resolveWordAudioUrl } from '@/platform/audioAssets'

const PROFILE = 'kokoro-us-female-af_heart'
const BASE = 'http://nas.local:18090'

beforeEach(() => {
  vi.stubGlobal('uni', {
    getStorageSync: (key: string) => (key === 'appxAssetBase' ? `${BASE}/` : null)
  })
  vi.mocked(loadJsonAsset).mockReset()
  vi.mocked(loadJsonAsset).mockImplementation(async (path: string) => {
    if (path === 'static/audio/profiles.json') {
      return [{ id: PROFILE, accent: 'us', gender: 'female' }] as never
    }
    if (path.endsWith('/word-index.json')) {
      return {
        version: 1,
        profile: PROFILE,
        words: {
          they: 'words/t/they.mp3',
          'table tennis': 'words/t/table_tennis.mp3'
        }
      } as never
    }
    throw new Error('not found')
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('word audio candidate', () => {
  it('accepts short words and phrases', () => {
    expect(isWordAudioCandidate('they')).toBe(true)
    expect(isWordAudioCandidate('table tennis')).toBe(true)
  })

  it('skips sentences and very long text', () => {
    expect(isWordAudioCandidate('The kingdom has a kind queen.')).toBe(false)
    expect(isWordAudioCandidate('a'.repeat(41))).toBe(false)
    expect(isWordAudioCandidate('   ')).toBe(false)
  })
})

describe('resolveWordAudioUrl', () => {
  it('maps a word to the NAS URL', async () => {
    await expect(resolveWordAudioUrl('they', 'us')).resolves.toBe(
      `${BASE}/static/audio/${PROFILE}/words/t/they.mp3`
    )
  })

  it('normalizes case and whitespace', async () => {
    await expect(resolveWordAudioUrl('  They  ', 'us')).resolves.toBe(
      `${BASE}/static/audio/${PROFILE}/words/t/they.mp3`
    )
    await expect(resolveWordAudioUrl('table   tennis', 'us')).resolves.toBe(
      `${BASE}/static/audio/${PROFILE}/words/t/table_tennis.mp3`
    )
  })

  it('returns null for sentences, missing words and unknown accents', async () => {
    await expect(resolveWordAudioUrl('The kingdom has a kind queen.', 'us')).resolves.toBeNull()
    await expect(resolveWordAudioUrl('apple', 'us')).resolves.toBeNull()
    await expect(resolveWordAudioUrl('they', 'uk')).resolves.toBeNull()
  })
})
