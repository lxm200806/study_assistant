import { describe, expect, it } from 'vitest'
import {
  atlasImagePath,
  displayAtlasUrl,
  pickAtlasSize,
  resolveAtlasIdSync
} from '@/utils/wordAtlas'

describe('appx word atlas', () => {
  it('keeps the remote image url outside the mini program', async () => {
    expect(await displayAtlasUrl(null)).toBe('')
    expect(await displayAtlasUrl('http://192.168.31.184:18090/static/atlas/256/abandon.webp')).toBe(
      'http://192.168.31.184:18090/static/atlas/256/abandon.webp'
    )
  })

  it('builds size-scoped image paths', () => {
    expect(atlasImagePath('a_box_of', 64)).toBe('static/atlas/64/a_box_of.webp')
    expect(atlasImagePath('abandon', 512)).toBe('static/atlas/512/abandon.webp')
  })

  it('picks the smallest tier covering css px * dpr', () => {
    expect(pickAtlasSize(48, 1)).toBe(64)
    expect(pickAtlasSize(100, 1)).toBe(128)
    expect(pickAtlasSize(100, 2)).toBe(256)
    expect(pickAtlasSize(200, 1)).toBe(256)
    expect(pickAtlasSize(300, 2)).toBe(512)
    expect(pickAtlasSize(360, 3)).toBe(512)
  })

  it('falls back to the default size for invalid input', () => {
    expect(pickAtlasSize(0, 2)).toBe(256)
    expect(pickAtlasSize(Number.NaN, 2)).toBe(256)
  })

  it('resolves underscore ids from spaced, hyphenated and compact forms', () => {
    const map: Record<string, string> = {
      'a-box-of': 'a_box_of',
      'good-morning': 'good_morning',
      bestseller: 'bestseller'
    }
    expect(resolveAtlasIdSync('a box of', map)).toBe('a_box_of')
    expect(resolveAtlasIdSync('good morning', map)).toBe('good_morning')
    expect(resolveAtlasIdSync('bestseller', map)).toBe('bestseller')
    expect(resolveAtlasIdSync('bm-unknown', map)).toBeNull()
  })

  it('prefers a sense-specific alias before the spelling fallback', () => {
    const map: Record<string, string> = {
      march: 'marching',
      'march#month': 'spring',
      august: 'majestic',
      'august#month': 'summer'
    }
    expect(resolveAtlasIdSync('March', map, 'month')).toBe('spring')
    expect(resolveAtlasIdSync('August', map, 'month')).toBe('summer')
    expect(resolveAtlasIdSync('March', map)).toBe('marching')
    expect(resolveAtlasIdSync('March', map, 'other')).toBe('marching')
  })
})
