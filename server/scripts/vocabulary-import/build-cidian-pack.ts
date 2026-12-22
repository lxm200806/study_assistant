import fs from 'fs'
import path from 'path'
import { ENGLISH_SENSES_BUILD, ENGLISH_SENSES_RUNTIME } from '../../src/data/paths'
import { vocabularyBooks } from '../../src/data/vocabulary'
import { collectBookWordEntries } from '../../src/data/vocabulary/book-entries'
import {
  clearSensesCache,
  loadSourceSenses,
  saveRuntimeShards,
  senseShardKey,
  type GlobalSense
} from '../../src/data/vocabulary/senses'

/**
 * 从 build/english/senses 的完整源词典筛出运行时发布包。
 *
 * 运行时只读取 books、units、heteronyms 实际引用的词条。源词典仍保留全部
 * 10 万条供离线校验和后续扩书使用；发布包写入 runtime/english/senses 并随镜像发货。
 */
function collectReferencedWords(): Set<string> {
  const words = new Set<string>()

  for (const book of vocabularyBooks) {
    const entries = collectBookWordEntries(book.words || [])
    for (const entry of entries) {
      const word = entry.word.trim().toLowerCase()
      if (word) words.add(word)
    }
  }

  const englishRuntimeDir = path.join(ENGLISH_SENSES_RUNTIME, '..')
  const unitsDir = path.join(englishRuntimeDir, 'units')
  if (fs.existsSync(unitsDir)) {
    for (const name of fs.readdirSync(unitsDir).filter(item => item.endsWith('.json'))) {
      const raw = JSON.parse(fs.readFileSync(path.join(unitsDir, name), 'utf-8')) as unknown
      const walk = (node: unknown): void => {
        if (Array.isArray(node)) {
          for (const item of node) walk(item)
          return
        }
        if (!node || typeof node !== 'object') return
        const record = node as Record<string, unknown>
        for (const key of ['word', 'headword', 'key']) {
          const value = record[key]
          if (typeof value === 'string' && value.trim()) words.add(value.trim().toLowerCase())
        }
        for (const value of Object.values(record)) walk(value)
      }
      walk(raw)
    }
  }

  const heteronymsPath = path.join(englishRuntimeDir, 'heteronyms.json')
  if (fs.existsSync(heteronymsPath)) {
    const raw = JSON.parse(fs.readFileSync(heteronymsPath, 'utf-8')) as Record<string, unknown>
    for (const key of Object.keys(raw)) {
      const word = String(key).split('#')[0].trim().toLowerCase()
      if (word) words.add(word)
    }
  }

  return words
}

function dirStats(dir: string): { files: number; bytes: number } {
  if (!fs.existsSync(dir)) return { files: 0, bytes: 0 }
  let files = 0
  let bytes = 0
  for (const name of fs.readdirSync(dir).filter(item => /^[a-z_]\.json$/i.test(item))) {
    files += 1
    bytes += fs.statSync(path.join(dir, name)).size
  }
  return { files, bytes }
}

function main(): void {
  const wanted = collectReferencedWords()
  const source = loadSourceSenses()
  const sourceCount = Object.keys(source).length
  console.log('引用词:', wanted.size, '源词典:', sourceCount)
  if (!sourceCount) throw new Error('源词典为空或不存在: ' + ENGLISH_SENSES_BUILD)

  const missing: string[] = []
  const buckets: Record<string, Record<string, GlobalSense>> = {}
  let kept = 0
  for (const [word, entry] of Object.entries(source)) {
    if (!wanted.has(word)) continue
    const shard = senseShardKey(word)
    if (!buckets[shard]) buckets[shard] = {}
    buckets[shard][word] = entry
    kept += 1
  }
  for (const word of wanted) {
    if (!source[word]) missing.push(word)
  }

  if (missing.length) {
    console.error('发布失败：缺少引用词', missing.length, '个')
    for (const word of missing.slice(0, 20)) console.error('  ', word)
    process.exitCode = 1
    return
  }

  const staleShards = fs.existsSync(ENGLISH_SENSES_RUNTIME)
    ? fs.readdirSync(ENGLISH_SENSES_RUNTIME).filter(name => /^[a-z_]\.json$/i.test(name))
    : []
  saveRuntimeShards(buckets)
  const produced = new Set(Object.keys(buckets))
  for (const file of staleShards) {
    if (!produced.has(file.replace(/\.json$/i, ''))) {
      fs.rmSync(path.join(ENGLISH_SENSES_RUNTIME, file))
    }
  }
  clearSensesCache()

  const src = dirStats(ENGLISH_SENSES_BUILD)
  const out = dirStats(ENGLISH_SENSES_RUNTIME)
  console.log(
    '源词典:',
    src.files + ' 片 / ' + (src.bytes / 1048576).toFixed(1) + 'MB',
    ENGLISH_SENSES_BUILD
  )
  console.log(
    '发布包:',
    out.files + ' 片 / ' + (out.bytes / 1048576).toFixed(1) + 'MB',
    ENGLISH_SENSES_RUNTIME
  )
  console.log('发布完成:', kept, '/', sourceCount, '条')
}

main()
