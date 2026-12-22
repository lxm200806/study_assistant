import fs from 'node:fs'
import path from 'node:path'
import { ENGLISH_RUNTIME, ENGLISH_SYLLABLES_BUILD } from '../paths'

export interface SourceSyllableEntry {
  word: string
  syllables: string
  phonetic: string
}

export interface RuntimeSyllableEntry {
  syllables: string
  phonetic: string
}

const RUNTIME_SYLLABLES_DIR = path.join(ENGLISH_RUNTIME, 'syllables')

export function syllableShardKey(word: string): string {
  const first = String(word || '').trim().toLowerCase().charAt(0)
  return first >= 'a' && first <= 'z' ? first : '_'
}

function normalizeWord(value: string): string {
  return String(value || '').trim().toLowerCase().normalize('NFC')
}

function normalizeSplit(value: string): string {
  return String(value || '')
    .trim()
    .normalize('NFC')
    .replace(/[-\u2010-\u2015\u2212]/g, '·')
}

function joinable(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '')
}

export function parseSyllableFile(content: string, source = 'syllables'): SourceSyllableEntry[] {
  const out: SourceSyllableEntry[] = []
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim()
    if (!line || line.startsWith('#')) continue
    const parts = line.split('\t')
    if (parts.length !== 3) {
      throw new Error(`${source}:${index + 1} 需要 3 个 Tab 分隔列：单词、音节拆分、音标`)
    }
    const word = normalizeWord(parts[0])
    const syllables = normalizeSplit(parts[1])
    const phonetic = parts[2].trim().normalize('NFC').replace(/[-\u2010-\u2015\u2212]/g, '·')
    if (!word || !syllables || !phonetic) {
      throw new Error(`${source}:${index + 1} 三列都不能为空`)
    }
    if (joinable(syllables) !== joinable(word)) {
      throw new Error(`${source}:${index + 1} 音节拆分无法还原单词: ${word} / ${syllables}`)
    }
    out.push({ word, syllables, phonetic })
  }
  return out
}

export function listSyllableSourceFiles(dir: string = ENGLISH_SYLLABLES_BUILD): string[] {
  if (!fs.existsSync(dir)) return []
  const files: string[] = []
  const categorized = ['words', 'phrases'].some(category => fs.existsSync(path.join(dir, category)))
  if (categorized) {
    for (const category of ['words', 'phrases']) {
      const categoryDir = path.join(dir, category)
      if (!fs.existsSync(categoryDir)) continue
      files.push(
        ...fs
          .readdirSync(categoryDir)
          .filter(name => /^[a-z_]\.txt$/i.test(name))
          .sort()
          .map(name => path.join(categoryDir, name))
      )
    }
    return files
  }
  return fs
    .readdirSync(dir)
    .filter(name => /^[a-z_]\.txt$/i.test(name))
    .sort()
    .map(name => path.join(dir, name))
}

export function loadSourceSyllables(dir: string = ENGLISH_SYLLABLES_BUILD): Map<string, SourceSyllableEntry> {
  const out = new Map<string, SourceSyllableEntry>()
  for (const file of listSyllableSourceFiles(dir)) {
    for (const entry of parseSyllableFile(fs.readFileSync(file, 'utf-8'), path.basename(file))) {
      if (out.has(entry.word)) throw new Error(`音节拆分重复: ${entry.word}`)
      out.set(entry.word, entry)
    }
  }
  return out
}

const runtimeCache = new Map<string, Record<string, RuntimeSyllableEntry>>()

function loadRuntimeShard(shard: string): Record<string, RuntimeSyllableEntry> {
  const cached = runtimeCache.get(shard)
  if (cached) return cached
  const file = path.join(RUNTIME_SYLLABLES_DIR, `${shard}.json`)
  if (!fs.existsSync(file)) {
    const empty: Record<string, RuntimeSyllableEntry> = {}
    runtimeCache.set(shard, empty)
    return empty
  }
  const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, RuntimeSyllableEntry>
  runtimeCache.set(shard, parsed)
  return parsed
}

export function clearSyllableCache(): void {
  runtimeCache.clear()
}

/** 服务端 enrichment 查询优先使用 build 音节源生成的运行时覆盖。 */
export function lookupSyllableOverride(word: string): RuntimeSyllableEntry | undefined {
  const key = normalizeWord(word)
  if (!key) return undefined
  return loadRuntimeShard(syllableShardKey(key))[key]
}
