import { describe, expect, it } from 'vitest'
import {
  enrichmentShardKey,
  toWordEnrichmentFullView,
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

describe('word enrichment full view', () => {
  it('returns null for a missing entry', () => {
    expect(toWordEnrichmentFullView(undefined)).toBeNull()
    expect(toWordEnrichmentFullView(null)).toBeNull()
  })

  it('guarantees the four view keys and passes book fields through', () => {
    const full = toWordEnrichmentFullView({
      meaningZh: '感到惊讶的',
      pos: ['adj.'],
      phonetic: { uk: 'səˈpraɪzd', us: 'sərˈpraɪzd' },
      examples: [{ en: 'I was surprised.', zh: '我很惊讶。', role: 'basic', source: 'senses' }],
      freq: { rank: 1195, band: '2' },
      audio: { us: 'word/us_aria/surprised.mp3' },
      provenance: { meaningZh: 'imsingee' }
    })
    expect(full).not.toBeNull()
    expect(full?.wordForms).toEqual([])
    expect(full?.phrases).toEqual([])
    expect(full?.syllables).toBeNull()
    expect(full?.pronunciation).toBeNull()
    expect(full?.meaningZh).toBe('感到惊讶的')
    expect(full?.phonetic?.us).toBe('sərˈpraɪzd')
    expect(full?.examples?.[0]).toEqual({ en: 'I was surprised.', zh: '我很惊讶。', role: 'basic', source: 'senses' })
    expect(full?.freq?.band).toBe('2')
    expect(full?.audio?.us).toBe('word/us_aria/surprised.mp3')
    expect(full?.provenance?.meaningZh).toBe('imsingee')
  })

  it('keeps merged wordForms/phrases/syllables/pronunciation alongside new fields', () => {
    const full = toWordEnrichmentFullView({
      wordForms: [{ kind: 'past', values: ['ran'] }],
      phrases: [{ text: 'run away', meanings: ['逃跑'] }],
      syllables: { spelling: 'run', uk: 'rʌn' },
      pronunciation: { phonemes: [{ symbol: 'r', audio: 'phonemes/5.mp3', letterIndexes: [0] }] },
      display: 'run',
      bookCodes: ['zhiyu-a1'],
      level: 'A1',
      story: 'run 源自古英语 rune…'
    })
    expect(full?.wordForms).toEqual([{ kind: 'past', values: ['ran'] }])
    expect(full?.phrases).toEqual([{ text: 'run away', meanings: ['逃跑'] }])
    expect(full?.syllables).toEqual({ spelling: 'run', uk: 'rʌn' })
    expect(full?.pronunciation?.phonemes?.[0]?.letterIndexes).toEqual([0])
    expect(full?.display).toBe('run')
    expect(full?.bookCodes).toEqual(['zhiyu-a1'])
    expect(full?.level).toBe('A1')
    expect(full?.story).toContain('古英语')
  })
})
