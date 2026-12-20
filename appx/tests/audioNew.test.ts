import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveNewAudioUrl } from '@/platform/audioNew'

beforeEach(() => {
  vi.stubGlobal('uni', {
    getStorageSync: (key: string) => (key === 'appxAssetBase' ? 'http://nas.local:8090/' : null)
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('resolveNewAudioUrl', () => {
  it('routes word and split audio to us-female under audio/', () => {
    expect(resolveNewAudioUrl('word/a.mp3')).toBe(
      'http://nas.local:8090/audio/us-female/word/a.mp3'
    )
    expect(resolveNewAudioUrl('split/a box of.mp3')).toBe(
      'http://nas.local:8090/audio/us-female/split/a%20box%20of.mp3'
    )
  })

  it('routes phoneme audio to us-female too', () => {
    expect(resolveNewAudioUrl('phonemes/40.mp3')).toBe(
      'http://nas.local:8090/audio/us-female/phonemes/40.mp3'
    )
  })
})
