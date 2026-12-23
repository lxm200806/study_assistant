import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ENGLISH_RUNTIME, ENGLISH_SYLLABLES_BUILD, ENGLISH_SYLLABLES_RUNTIME } from '../paths'
import { clearWordEnrichmentCache, lookupWordEnrichment } from './enrichment'
import {
  clearSyllableCache,
  listSyllableSourceFiles,
  loadSourceSyllables,
  lookupSyllableOverride,
  parseSyllableFile,
  syllableShardKey
} from './syllables'

describe('音节拆分维护源', () => {
  it('按 Tab 解析三列并拒绝无法还原的拆分', () => {
    const parsed = parseSyllableFile('# comment\n\nbanana\tba·na·na\tbə·ˈnɑː·nə\n')
    expect(parsed).toEqual([{ word: 'banana', syllables: 'ba·na·na', phonetic: 'bə·ˈnɑː·nə' }])
    expect(parseSyllableFile('half past five\thalf-past-five\thɑːf-pɑːst-faɪv\n')[0]).toEqual({
      word: 'half past five',
      syllables: 'half·past·five',
      phonetic: 'hɑːf·pɑːst·faɪv'
    })
    expect(() => parseSyllableFile('banana\tba-na\n')).toThrow(/3 个 Tab/)
    expect(() => parseSyllableFile('banana\tba-na-na-x\tphonetic\n')).toThrow(/无法还原/)
  })

  it('words / phrases 分目录覆盖现有音节数据，单字母不重复维护', () => {
    const source = loadSourceSyllables(ENGLISH_SYLLABLES_BUILD)
    expect(source.size).toBeGreaterThanOrEqual(21720)
    expect(source.get('banana')).toEqual({
      word: 'banana',
      syllables: 'ba·na·na',
      phonetic: 'bə·ˈnɑː·nə'
    })
    expect(source.get('half past five')?.syllables).toBe('half·past·five')
    const files = listSyllableSourceFiles(ENGLISH_SYLLABLES_BUILD)
    expect(files.length).toBe(53)
    for (const file of files) {
      const shard = path.basename(file, '.txt')
      const category = path.basename(path.dirname(file))
      for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        if (!line.trim() || line.startsWith('#')) continue
        const [word, split, phonetic] = line.split('\t')
        expect(syllableShardKey(word)).toBe(shard)
        expect(/\s/.test(word)).toBe(category === 'phrases')
        expect(split.replace(/[^a-z0-9]/gi, '')).toBe(word.replace(/[^a-z0-9]/gi, ''))
        expect(phonetic.length).toBeGreaterThan(0)
      }
    }

    const enrichmentDir = path.join(ENGLISH_RUNTIME, 'enrichment')
    for (const name of fs.readdirSync(enrichmentDir).filter(file => file.endsWith('.json'))) {
      const data = JSON.parse(fs.readFileSync(path.join(enrichmentDir, name), 'utf8')) as Record<string, {
        syllables?: { spelling?: string }
      }>
      for (const [word, entry] of Object.entries(data)) {
        const key = word.toLowerCase()
        if (!entry.syllables?.spelling || /^[a-z]$/.test(key)) continue
        expect(source.has(key), word).toBe(true)
      }
    }
  })

  it('生成 runtime 音节覆盖并被 enrichment 查询优先采用', () => {
    const source = loadSourceSyllables(ENGLISH_SYLLABLES_BUILD)
    const manifest = JSON.parse(fs.readFileSync(path.join(ENGLISH_SYLLABLES_RUNTIME, 'manifest.json'), 'utf8')) as {
      wordCount: number
      phraseCount: number
      shardCount: number
    }
    expect(manifest.wordCount).toBe(22891)
    expect(manifest.phraseCount).toBe(1720)
    expect(manifest.wordCount + manifest.phraseCount).toBe(source.size)
    expect(manifest.shardCount).toBe(27)

    clearSyllableCache()
    clearWordEnrichmentCache()
    expect(lookupSyllableOverride('banana')).toEqual({ syllables: 'ba·na·na', phonetic: 'bə·ˈnɑː·nə' })
    const enrichment = lookupWordEnrichment('banana')
    expect(enrichment?.syllables?.spelling).toBe('ba·na·na')
    expect(enrichment?.syllables?.uk).toBe('bə·ˈnɑː·nə')
    expect(lookupWordEnrichment('half past five')?.syllables?.spelling).toBe('half·past·five')
  })
})
