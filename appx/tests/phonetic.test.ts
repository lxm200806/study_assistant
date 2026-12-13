import { describe, expect, it } from 'vitest'
import { formatPhonetics } from '@/utils/phonetic'

describe('formatPhonetics', () => {
  it('shows British and American phonetics side by side', () => {
    expect(formatPhonetics({ phoneticUk: '/nəʊ/', phoneticUs: '/noʊ/' })).toBe(
      '英 /nəʊ/ · 美 /noʊ/'
    )
  })

  it('labels a single accent', () => {
    expect(formatPhonetics({ phoneticUk: '/nəʊ/' })).toBe('英 /nəʊ/')
    expect(formatPhonetics({ phoneticUs: '/noʊ/' })).toBe('美 /noʊ/')
  })

  it('deduplicates identical accents', () => {
    expect(formatPhonetics({ phoneticUk: '/naʊ/', phoneticUs: '/naʊ/' })).toBe(
      '英/美 /naʊ/'
    )
  })

  it('falls back to the generic phonetic', () => {
    expect(formatPhonetics({ phonetic: '/naʊ/' })).toBe('/naʊ/')
    expect(formatPhonetics({ phonetic: '  /naʊ/  ' })).toBe('/naʊ/')
  })

  it('returns an empty string when no phonetic exists', () => {
    expect(formatPhonetics(null)).toBe('')
    expect(formatPhonetics({ phonetic: '', phoneticUk: '  ', phoneticUs: null })).toBe('')
  })
})
