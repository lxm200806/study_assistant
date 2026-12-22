import fs from 'fs'
import os from 'node:os'
import path from 'path'
import { describe, expect, it, vi } from 'vitest'
import {
  asFlatSense,
  clearSensesCache,
  loadSenseHeads,
  lookupSense,
  normalizePos,
  normalizeSenseEntry,
  readSourceShardFile,
  saveGlobalSenses,
  senseCategoryOf,
  senseShardPath,
  sensesDirPath,
  senseWithExamples,
  type GlobalSense
} from './senses'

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

  it('serves a repeated limit from cache instead of re-reading shards', () => {
    clearSensesCache()
    loadSenseHeads(20)

    const spy = vi.spyOn(fs, 'readFileSync')
    const heads = loadSenseHeads(20)
    const shardReads = spy.mock.calls
      .map(call => String(call[0]).replace(/\\/g, '/'))
      .filter(file => file.includes('/senses/') && file.endsWith('.json'))
    spy.mockRestore()
    clearSensesCache()

    expect(shardReads).toHaveLength(0)
    expect(heads).toHaveLength(20)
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


describe('normalizePos', () => {
  it('folds phrase spellings onto one canonical form', () => {
    expect(normalizePos('phrase')).toBe('phr.')
    expect(normalizePos('phr')).toBe('phr.')
    expect(normalizePos('phr.')).toBe('phr.')
  })

  it('folds missing dots and vt/vi onto the head form', () => {
    expect(normalizePos('n')).toBe('n.')
    expect(normalizePos('adj')).toBe('adj.')
    expect(normalizePos('vt.')).toBe('v.')
    expect(normalizePos('vi.')).toBe('v.')
    expect(normalizePos('abbr')).toBe('abbr.')
  })

  it('keeps unknown spellings untouched', () => {
    expect(normalizePos('comb. form')).toBe('comb. form')
    expect(normalizePos('n./v.')).toBe('n./v.')
  })

  it('passes empty values through', () => {
    expect(normalizePos('')).toBe('')
    expect(normalizePos(undefined)).toBeUndefined()
  })
})

describe('shard write / cache', () => {
  const probeEntry = (): GlobalSense => ({
    meanings: [{ meaning: { zh: '测试' }, sentences: [{ en: 'A test sentence.', role: 'basic' }], pos: 'phrase' }],
    status: 'llm'
  })

  // saveGlobalSenses 写源词典（build 层）；发布包由 cidian:build 从它筛出。
  it('writes readable JSON and canonicalizes pos into the source lexicon', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiyu-senses-'))
    try {
      const sense = probeEntry()
      sense.kind = 'word'
      saveGlobalSenses({ xprobe: sense }, ['xprobe'], dir)
      const shard = senseShardPath('x', dir, 'words')
      const raw = fs.readFileSync(shard, 'utf-8')
      // 人工维护源使用 2 空格缩进，不能退化成单行 JSON。
      expect(raw).toContain('\n  "xprobe": {')
      expect(raw.split('\n').length).toBeGreaterThan(3)
      const written = JSON.parse(raw)
      expect(written.xprobe.kind).toBeUndefined()
      expect(written.xprobe.meanings[0].pos).toBe('phr.')
      expect(readSourceShardFile(shard).xprobe.kind).toBe('word')
      expect(lookupSense('xprobe')).toBeUndefined()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
      clearSensesCache()
    }
  })

  it('refreshes the heads cache after clearSensesCache', () => {
    clearSensesCache()
    const first = loadSenseHeads(5).map(item => item.word)
    const spy = vi.spyOn(fs, 'readFileSync')
    expect(loadSenseHeads(5).map(item => item.word)).toEqual(first)
    expect(spy).not.toHaveBeenCalled()
    clearSensesCache()
    expect(loadSenseHeads(5).map(item => item.word)).toEqual(first)
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
    clearSensesCache()
  })
})

describe('senseCategoryOf', () => {
  it('separates letters, phrases, and ordinary words', () => {
    expect(senseCategoryOf('a')).toBe('letters')
    expect(senseCategoryOf('Z')).toBe('letters')
    expect(senseCategoryOf('a lot of')).toBe('phrases')
    expect(senseCategoryOf('apple')).toBe('words')
    expect(senseCategoryOf('T-shirt')).toBe('words')
    expect(senseCategoryOf('.')).toBe('words')
  })
})
