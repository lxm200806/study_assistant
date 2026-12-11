import fs from 'fs'
import { describe, expect, it, vi } from 'vitest'
import { asFlatSense, clearSensesCache, loadSenseHeads, normalizeSenseEntry, sensesDirPath, senseWithExamples } from './senses'

describe('loadSenseHeads', () => {
  it('limit 20 returns 20 words without reading every sense shard', () => {
    clearSensesCache()
    const spy = vi.spyOn(fs, 'readFileSync')
    const heads = loadSenseHeads(20)
    const shardReads = spy.mock.calls
      .map(call => String(call[0]).replace(/\\/g, '/'))
      .filter(file => file.includes('/senses/') && file.endsWith('.json'))
    const shardCount = fs.readdirSync(sensesDirPath()).filter(name => name.endsWith('.json')).length
    spy.mockRestore()
    clearSensesCache()

    expect(heads).toHaveLength(20)
    expect(shardReads.length).toBeGreaterThan(0)
    expect(shardReads.length).toBeLessThan(shardCount)
  })
})

describe('senseWithExamples / nested senses', () => {
  it('stores one example as basic sentence under meanings[0]', () => {
    const sense = senseWithExamples({
      meaning: '飞',
      englishMeaning: 'to move through the air',
      phonetic: '/flaɪ/',
      examples: ['Birds fly over the school.']
    })
    expect(sense.meanings[0].meaning).toEqual({ zh: '飞', en: 'to move through the air' })
    expect(sense.meanings[0].sentences).toEqual([
      { en: 'Birds fly over the school.', role: 'basic' }
    ])
    expect(asFlatSense(sense).exampleSentence).toBe('Birds fly over the school.')
  })

  it('stores extra example as ext when examples has a second sentence', () => {
    const sense = senseWithExamples({
      meaning: '飞；苍蝇',
      englishMeaning: 'to move through the air; a small insect',
      phonetic: '/flaɪ/',
      exampleSentence: 'Birds fly over the school.',
      examples: ['A fly sits on the window.']
    })
    const flat = asFlatSense(sense)
    expect(flat.exampleSentence).toBe('Birds fly over the school.')
    expect(flat.examExample).toBe('A fly sits on the window.')
    expect(sense.meanings[0].sentences.map(s => s.role)).toEqual(['basic', 'ext'])
  })

  it('lifts sentences nested inside meaning into the meaning block', () => {
    const sense = normalizeSenseEntry({
      meanings: [
        {
          pos: 'v.',
          meaning: {
            zh: '聚会',
            en: 'to meet socially',
            sentences: [{ en: "Let's get together.", zh: '聚一聚吧。', role: 'basic' }]
          }
        }
      ],
      status: 'llm'
    })
    expect(sense.meanings[0].sentences).toEqual([
      { en: "Let's get together.", zh: '聚一聚吧。', role: 'basic' }
    ])
  })

  it('collapses identical UK/US phonetics into a generic g entry', () => {
    const sense = normalizeSenseEntry({
      meanings: [{ meaning: { zh: '绝对' }, sentences: [] }],
      phonetic: { uk: '/ˈæbsəluːt/', us: '/ˈæbsəluːt/' },
      status: 'llm'
    })
    expect(sense.phonetic).toEqual({ g: '/ˈæbsəluːt/' })
  })

  it('keeps differing UK/US phonetics separate', () => {
    const sense = normalizeSenseEntry({
      meanings: [{ meaning: { zh: '番茄' }, sentences: [] }],
      phonetic: { uk: '/təˈmɑːtəʊ/', us: '/təˈmeɪtoʊ/' },
      status: 'llm'
    })
    expect(sense.phonetic).toEqual({
      uk: '/təˈmɑːtəʊ/',
      us: '/təˈmeɪtoʊ/'
    })
  })

  it('turns g + one accent into an explicit UK/US pair', () => {
    const sense = normalizeSenseEntry({
      meanings: [{ meaning: { zh: '歌曲' }, sentences: [] }],
      phonetic: { g: '/sɒŋ/', us: '/sɔːŋ/' },
      status: 'llm'
    })
    expect(sense.phonetic).toEqual({ uk: '/sɒŋ/', us: '/sɔːŋ/' })
  })

  it('normalizes old flat entries into nested shape', () => {
    const sense = normalizeSenseEntry({
      meaning: '放弃',
      englishMeaning: 'to leave behind',
      phonetic: '/əˈbændən/',
      exampleSentence: 'Do not abandon hope.',
      exampleSentenceZh: '不要放弃希望。',
      examExample: 'They abandoned the plan.',
      cefr: 'B2',
      status: 'verified',
      origin: 'word-atlas'
    })
    expect(sense.level).toBe('B2')
    expect(sense.phonetic).toEqual({ g: '/əˈbændən/' })
    expect(sense.meanings[0].meaning.zh).toBe('放弃')
    expect(sense.status).toBe('verified')
  })
})
