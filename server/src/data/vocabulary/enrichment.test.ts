import { describe, expect, it } from 'vitest'
import {
  enrichmentShardKey,
  toWordEnrichmentView,
  WORD_FORM_LABELS,
  type WordEnrichment
} from './enrichment'

describe('word enrichment', () => {
  it('maps words to lowercase shards', () => {
    expect(enrichmentShardKey('Run')).toBe('r')
    expect(enrichmentShardKey('ice cream')).toBe('i')
    expect(enrichmentShardKey('1st')).toBe('_')
  })

  it('builds a view with Chinese form labels and filters empty groups', () => {
    const entry: WordEnrichment = {
      wordForms: [
        { kind: 'past', values: ['ran'] },
        { kind: 'pastParticiple', values: [] },
        { kind: 'other', values: ['custom'] }
      ],
      phrases: [
        { text: 'run away', meanings: ['逃跑；失控'] },
        { text: '', meanings: [] }
      ],
      syllables: { spelling: 'run', uk: 'rʌn', us: 'rʌn' }
    }
    const view = toWordEnrichmentView(entry)
    expect(view).not.toBeNull()
    expect(view?.wordForms).toEqual([
      { kind: 'past', label: WORD_FORM_LABELS.past, values: ['ran'] },
      { kind: 'other', label: WORD_FORM_LABELS.other, values: ['custom'] }
    ])
    expect(view?.phrases).toEqual([{ text: 'run away', meanings: ['逃跑；失控'] }])
    expect(view?.syllables).toEqual({ spelling: 'run', uk: 'rʌn', us: 'rʌn' })
  })

  it('returns null when there is nothing to show', () => {
    expect(toWordEnrichmentView(undefined)).toBeNull()
    expect(toWordEnrichmentView({})).toBeNull()
    expect(toWordEnrichmentView({ phrases: [] })).toBeNull()
  })

  it('passes pronunciation audio and syllable timings through', () => {
    const view = toWordEnrichmentView({
      pronunciation: {
        wordAudio: 'word/happy.mp3',
        slowAudio: 'split/happy.mp3',
        syllableClips: [
          { startMs: 1066, durationMs: 631 },
          { startMs: 1875, durationMs: 614 }
        ],
        phonemes: [
          { symbol: 'h', audio: 'phonemes/40.mp3' },
          { symbol: 'æ', audio: 'phonemes/115.mp3' }
        ]
      }
    })
    expect(view?.pronunciation?.slowAudio).toBe('split/happy.mp3')
    expect(view?.pronunciation?.syllableClips).toHaveLength(2)
    expect(view?.pronunciation?.phonemes?.[1]).toEqual({ symbol: 'æ', audio: 'phonemes/115.mp3' })
  })
})
