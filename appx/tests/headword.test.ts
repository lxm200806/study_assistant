import { describe, expect, it } from 'vitest'
import { displayHeadword } from '@/utils/headword'

describe('displayHeadword', () => {
  it('uses the server-provided display form', () => {
    expect(displayHeadword({ word: 'may', display: 'May' })).toBe('May')
    expect(displayHeadword({ word: 'monday', display: 'Monday' })).toBe('Monday')
    expect(displayHeadword({ word: 'youtube', display: 'YouTube' })).toBe('YouTube')
  })

  it('falls back to the raw word when no display is provided', () => {
    expect(displayHeadword({ word: 'march' })).toBe('march')
    expect(displayHeadword({ word: 'march', display: '  ' })).toBe('march')
  })
})
