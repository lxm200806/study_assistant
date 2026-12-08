import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/platform/audioAssets', () => ({
  resolveWordAudioUrl: vi.fn(async () => null),
  resolveExampleAudioUrl: vi.fn(async () => null)
}))

import { resolveExampleAudioUrl, resolveWordAudioUrl } from '@/platform/audioAssets'
import { buildTtsUrl, speakTts } from '@/platform/tts'

class FakeAudio {
  src = ''
  ended: (() => void) | null = null
  errored: (() => void) | null = null
  stopped: (() => void) | null = null

  constructor(private readonly succeed = false) {}

  onEnded(callback: () => void) {
    this.ended = callback
  }

  onError(callback: () => void) {
    this.errored = callback
  }

  onStop(callback: () => void) {
    this.stopped = callback
  }

  play() {
    queueMicrotask(() => {
      if (this.succeed) this.ended?.()
      else this.errored?.()
    })
  }

  destroy() {
    // ignore
  }

  stop() {
    this.stopped?.()
  }
}

function installUniMock(succeed = false): FakeAudio[] {
  const created: FakeAudio[] = []
  vi.stubGlobal('uni', {
    getStorageSync: () => null,
    createInnerAudioContext: () => {
      const audio = new FakeAudio(succeed)
      created.push(audio)
      return audio
    }
  })
  return created
}

beforeEach(() => {
  vi.mocked(resolveWordAudioUrl).mockReset()
  vi.mocked(resolveWordAudioUrl).mockResolvedValue(null)
  vi.mocked(resolveExampleAudioUrl).mockReset()
  vi.mocked(resolveExampleAudioUrl).mockResolvedValue(null)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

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

describe('appx tts playback', () => {
  it('plays a direct NAS URL without calling the API', async () => {
    vi.mocked(resolveWordAudioUrl).mockResolvedValue(
      'http://nas.local:18090/static/audio/kokoro-us-female-af_heart/words/t/they.mp3'
    )
    const created = installUniMock(true)

    await speakTts('they', 'us')

    expect(created).toHaveLength(1)
    expect(created[0].src).toContain('nas.local')
    expect(created[0].src).not.toContain('/api/tts')
  })

  it('plays a direct NAS example URL without calling the API', async () => {
    vi.mocked(resolveExampleAudioUrl).mockResolvedValue(
      'http://nas.local:18090/static/audio/kokoro-us-female-af_heart/examples/ef/efc229be01f1d5145e071e70f5dc745d.mp3'
    )
    const created = installUniMock(true)

    await speakTts('The kingdom has a kind queen.', 'us')

    expect(created).toHaveLength(1)
    expect(created[0].src).toContain('/examples/')
    expect(created[0].src).not.toContain('/api/tts')
  })

  it('falls back to API resolution when the direct NAS URL fails', async () => {
    vi.mocked(resolveWordAudioUrl).mockResolvedValue(
      'http://nas.local:18090/static/audio/kokoro-us-female-af_heart/words/t/they.mp3'
    )
    const created = installUniMock(false)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    await expect(speakTts('they', 'us')).resolves.toBeUndefined()

    expect(created).toHaveLength(2)
    expect(created[0].src).not.toContain('/api/tts')
    expect(created[1].src).toContain('/api/tts')
    expect(created[1].src).not.toContain('local=1')
    expect(warn).toHaveBeenCalled()
  })

  it('uses the API for sentences and skips playback when it fails', async () => {
    const created = installUniMock(false)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    await expect(speakTts('The kingdom has a kind queen.', 'us')).resolves.toBeUndefined()

    expect(created).toHaveLength(1)
    expect(created[0].src).toContain('/api/tts')
    expect(warn).toHaveBeenCalled()
  })

  it('plays a sentence through the API when available', async () => {
    const created = installUniMock(true)

    await expect(speakTts('The kingdom has a kind queen.', 'us')).resolves.toBeUndefined()

    expect(created).toHaveLength(1)
    expect(created[0].src).toContain('/api/tts')
  })
})
