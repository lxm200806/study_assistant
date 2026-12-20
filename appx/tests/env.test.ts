import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyRuntimeConfig,
  getAssetBaseUrl,
  getAudioRoot,
  parseRuntimeConfig,
  resetRuntimeConfigForTests
} from '@/config/env'

describe('runtime asset config', () => {
  beforeEach(() => {
    resetRuntimeConfigForTests()
    vi.stubGlobal('uni', {
      getStorageSync: () => null,
      setStorageSync: vi.fn(),
      removeStorageSync: vi.fn()
    })
  })

  afterEach(() => {
    resetRuntimeConfigForTests()
  })

  it('reads assetBase from config.json and ignores unknown fields', () => {
    expect(parseRuntimeConfig({ assetBase: 'http://cdn.example.com/static/', extra: 1 })).toEqual({
      assetBase: 'http://cdn.example.com/static'
    })
    expect(parseRuntimeConfig(null)).toEqual({})
    expect(parseRuntimeConfig('nope')).toEqual({})
  })

  it('uses runtime config when local storage is empty', () => {
    applyRuntimeConfig({ assetBase: 'http://cdn.example.com/atlas' })
    expect(getAssetBaseUrl()).toBe('http://cdn.example.com/atlas')
  })

  it('keeps local storage ahead of runtime config', () => {
    vi.stubGlobal('uni', {
      getStorageSync: (key: string) => (key === 'appxAssetBase' ? 'http://local.override' : null),
      setStorageSync: vi.fn(),
      removeStorageSync: vi.fn()
    })
    applyRuntimeConfig({ assetBase: 'http://cdn.example.com/atlas' })
    expect(getAssetBaseUrl()).toBe('http://local.override')
  })

  it('reads audioRoot from config.json and falls back to the built-in version root', () => {
    expect(getAudioRoot()).toBe('us-female')
    expect(parseRuntimeConfig({ audioRoot: '/audio_v2/us-female/' })).toEqual({
      audioRoot: 'audio_v2/us-female'
    })
    applyRuntimeConfig({ audioRoot: 'us-female' })
    expect(getAudioRoot()).toBe('us-female')
  })
})
