import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ENGLISH_RUNTIME, ENGLISH_SENSES_BUILD } from '../paths'
import {
  SENSE_SOURCE_CHUNK_MAX,
  listShardFiles,
  loadSourceSenses,
  planSourceSenseFiles
} from './senses'

function readJson(file: string): Record<string, Record<string, unknown>> {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, Record<string, unknown>>
}

describe('英文词典源分类', () => {
  it('words / phrases / letters 分类完整且互斥', () => {
    const source = loadSourceSenses()
    const lettersFile = path.join(ENGLISH_SENSES_BUILD, 'letters', 'letters.json')
    const files = listShardFiles(ENGLISH_SENSES_BUILD)
    const words: Record<string, Record<string, unknown>> = {}
    const phrases: Record<string, Record<string, unknown>> = {}
    for (const file of files) {
      if (file === lettersFile) continue
      const category = path.relative(ENGLISH_SENSES_BUILD, file).split(path.sep)[0]
      Object.assign(category === 'words' ? words : phrases, readJson(file))
    }
    const letters = readJson(lettersFile)

    expect(Object.keys(letters).sort()).toEqual('abcdefghijklmnopqrstuvwxyz'.split(''))
    expect(Object.keys(words).every(word => !/^[a-z]$/i.test(word) && !/\s/.test(word))).toBe(true)
    expect(Object.keys(phrases).every(word => /\s/.test(word))).toBe(true)
    expect(Object.keys(words).length + Object.keys(phrases).length + Object.keys(letters).length).toBe(Object.keys(source).length)
    expect(fs.readdirSync(ENGLISH_SENSES_BUILD).filter(name => /^[a-z_]\.json$/i.test(name))).toEqual([])
    expect(files.length).toBeGreaterThan(1000)
    const plan = planSourceSenseFiles(source)
    expect(plan.files.size).toBe(files.length)
    for (const entries of plan.files.values()) {
      expect(Object.keys(entries).length).toBeLessThanOrEqual(SENSE_SOURCE_CHUNK_MAX)
    }
    const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
    for (const file of plan.files.keys()) {
      for (const segment of path.relative(ENGLISH_SENSES_BUILD, file).replace(/\.json$/i, '').split(path.sep)) {
        expect(segment, file).not.toMatch(reserved)
      }
    }
    expect(path.relative(ENGLISH_SENSES_BUILD, plan.wordPaths.get('apple')!).split(path.sep).join('/')).toBe('words/a/ap.json')
    const readable = fs.readFileSync(path.join(ENGLISH_SENSES_BUILD, 'words', 'a', 'ap.json'), 'utf8')
    expect(readable).toContain('\n  "apple": {')
  })

  it('自然拼读源覆盖现有音素和字母组合，并同步到 runtime', () => {
    const sourceDir = path.join(ENGLISH_SENSES_BUILD, 'phonics')
    const runtimeDir = path.join(ENGLISH_RUNTIME, 'phonics')
    const phonemes = readJson(path.join(sourceDir, 'phonemes.json'))
    const combinations = readJson(path.join(sourceDir, 'letter-combinations.json'))
    const runtimePhonemes = readJson(path.join(runtimeDir, 'phonemes.json'))
    const runtimeCombinations = readJson(path.join(runtimeDir, 'letter-combinations.json'))
    expect(runtimePhonemes).toEqual(phonemes)
    expect(runtimeCombinations).toEqual(combinations)

    const manifest = JSON.parse(fs.readFileSync(path.join(runtimeDir, 'manifest.json'), 'utf8')) as {
      phonemeCount: number
      letterCombinationCount: number
    }
    expect(manifest.phonemeCount).toBe(Object.keys(phonemes).length)
    expect(manifest.letterCombinationCount).toBe(Object.keys(combinations).length)

    const enrichmentDir = path.join(ENGLISH_RUNTIME, 'enrichment')
    const observedSymbols = new Set<string>()
    const observedCombinations = new Set<string>()
    for (const name of fs.readdirSync(enrichmentDir).filter(file => file.endsWith('.json'))) {
      const data = JSON.parse(fs.readFileSync(path.join(enrichmentDir, name), 'utf8')) as Record<string, {
        pronunciation?: { phonemes?: Array<{ symbol?: string; letterIndexes?: number[] }> }
      }>
      for (const [rawWord, entry] of Object.entries(data)) {
        const word = rawWord.toLowerCase()
        for (const phoneme of entry.pronunciation?.phonemes || []) {
          const symbol = String(phoneme.symbol || '').trim()
          if (symbol) observedSymbols.add(symbol)
          const letters = (phoneme.letterIndexes || []).map(index => word[index] || '').join('')
          if (letters) observedCombinations.add(letters)
        }
      }
    }
    for (const symbol of observedSymbols) expect(phonemes[symbol], symbol).toBeTruthy()
    for (const letters of observedCombinations) expect(combinations[letters], letters).toBeTruthy()
    expect(Object.keys(phonemes).length).toBeGreaterThanOrEqual(observedSymbols.size)
    expect(Object.keys(combinations).length).toBeGreaterThanOrEqual(observedCombinations.size)
  })
})
