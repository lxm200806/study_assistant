import { describe, expect, it } from 'vitest'
import {
  CONTENT_ID_NAMESPACE,
  bookContentId,
  uuidv5,
  vocabularyContentId
} from './content-id'

describe('content id', () => {
  it('matches the RFC 4122 UUID v5 test vector', () => {
    const dnsNamespace = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'
    expect(uuidv5('python.org', dnsNamespace)).toBe(
      '886313e1-3b8a-5372-9b90-0c9aee199e5d'
    )
  })

  it('is deterministic and version 5', () => {
    expect(vocabularyContentId('apple')).toBe(vocabularyContentId('apple'))
    expect(bookContentId('pep-g3a-2024')).toBe(bookContentId('pep-g3a-2024'))
    expect(vocabularyContentId('apple')).not.toBe(vocabularyContentId('apples'))
    expect(vocabularyContentId('apple')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    )
  })

  it('uses the fixed content namespace', () => {
    expect(CONTENT_ID_NAMESPACE).toBe('9f0e114c-71ce-4f62-a9b4-db4f9d43eadf')
  })

  it('keeps the default sense ID stable and gives other senses their own IDs', () => {
    expect(vocabularyContentId('may')).toBe(vocabularyContentId('may', ''))
    expect(vocabularyContentId('may', 'month')).toBe(vocabularyContentId('may', 'month'))
    expect(vocabularyContentId('may', 'month')).not.toBe(vocabularyContentId('may'))
  })
})
