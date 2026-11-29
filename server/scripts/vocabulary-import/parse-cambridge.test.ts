import { describe, expect, it } from 'vitest'
import { parseCambridgeOfficialList, parseCambridgePdfText } from './parse-cambridge'

const SAMPLE = `
a/an (det)
a few (det)
cup (n)
key (n)
page (n)
contents (n)
introduction (n)
organisation (n)
background (n)
green (adj)
example (n)
word (n)
list (n)
topic (n)
vocabulary (n)
not (adv)
schools (n)

Appendix 1
`

describe('parseCambridgePdfText', () => {
  it('keeps legitimate content words that used to be skipped', () => {
    const words = parseCambridgePdfText(SAMPLE)
    for (const word of ['cup', 'key', 'page', 'contents', 'introduction', 'organisation', 'background', 'green', 'example', 'word', 'list', 'topic', 'vocabulary']) {
      expect(words).toContain(word)
    }
  })

  it('still drops articles, function words and page artifacts', () => {
    const words = parseCambridgePdfText(SAMPLE)
    for (const word of ['a', 'an', 'the', 'not', 'schools']) {
      expect(words).not.toContain(word)
    }
  })

  it('returns the alphabetical section separately', () => {
    const parsed = parseCambridgeOfficialList(SAMPLE)
    expect(parsed.alpha).toEqual(expect.arrayContaining(['cup', 'key', 'green', 'word']))
  })
})
