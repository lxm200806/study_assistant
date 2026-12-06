import { describe, expect, it } from 'vitest'
import { buildTtsUrl } from '@/platform/tts'

describe('appx tts url', () => {
  it('encodes the word, accent and token', () => {
    const url = buildTtsUrl('hello world', {
      baseUrl: 'http://127.0.0.1:3005/api/',
      token: 'a b',
      accent: 'uk'
    })
    expect(url).toBe(
      'http://127.0.0.1:3005/api/tts?word=hello%20world&accent=uk&token=a%20b'
    )
  })

  it('omits token and accent by default', () => {
    const url = buildTtsUrl('room', { baseUrl: 'http://x/api', token: null })
    expect(url).toBe('http://x/api/tts?word=room')
  })
})
