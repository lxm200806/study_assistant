import { describe, expect, it, vi } from 'vitest'

vi.mock('@/platform/runtime', () => ({
  isBrowserH5: () => true
}))

vi.mock('@/utils/api', () => ({
  getApiBaseUrl: () => 'https://app.test/api',
  getAuthToken: () => 'token-1'
}))

import { getWordAudioUrl, setTtsGender } from './tts'

describe('unified TTS URL', () => {
  it('uses the backend for H5 female words instead of Youdao', () => {
    setTtsGender('female')

    const url = getWordAudioUrl('apple')

    expect(url).toBe('https://app.test/api/tts?word=apple&token=token-1')
    expect(url).not.toContain('youdao')
  })

  it('keeps the selected gender on backend requests', () => {
    setTtsGender('male')

    const url = getWordAudioUrl('apple')

    expect(url).toBe(
      'https://app.test/api/tts?word=apple&gender=male&token=token-1'
    )
    expect(url).not.toContain('youdao')
  })
})
