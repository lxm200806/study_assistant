#!/usr/bin/env node
/**
 * 把 asset-diff/audio-voice-convert-sources.jsonl 转成 WSL Seed-VC 输入。
 * 输出 items-all.json、8 个轮询分区和 smoke4.json（如果条目足够）。
 */

import fs from 'node:fs'
import path from 'node:path'

const scriptDir = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const repoRoot = path.resolve(scriptDir, '../..')
const diffFile = path.join(
  repoRoot,
  'server', 'data', 'build', 'english', 'exports', 'asset-diff', 'audio-voice-convert-sources.jsonl'
)
const outDir = path.join(repoRoot, 'server', 'data', 'artifacts', 'english', 'seedvc-all-words')
const inputDir = path.join(outDir, 'inputs')
const WSL_ALL_WORDS = '/mnt/d/zhiyu/zhiyuguanji/all_words'
const WORKERS = 8

if (!fs.existsSync(diffFile)) throw new Error(`找不到差异清单: ${diffFile}`)
const rows = fs.readFileSync(diffFile, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
const items = rows.map(row => ({
  word: String(row.term).trim().toLowerCase(),
  kind: 'word',
  src: `${WSL_ALL_WORDS}/${String(row.file).replace(/^\/+/, '')}`,
  voice: row.voice
}))

fs.mkdirSync(inputDir, { recursive: true })
for (const dir of ['out', 'parts', 'logs']) {
  fs.mkdirSync(path.join(outDir, dir), { recursive: true })
}
const compact = value => `${JSON.stringify(value)}\n`
fs.writeFileSync(path.join(outDir, 'items-all.json'), `${JSON.stringify(items, null, 1)}\n`)
fs.writeFileSync(path.join(outDir, 'smoke4.json'), `${JSON.stringify(items.slice(0, 4), null, 1)}\n`)
const buckets = Array.from({ length: WORKERS }, () => [])
items.forEach((item, index) => buckets[index % WORKERS].push(item))
buckets.forEach((bucket, index) => {
  fs.writeFileSync(path.join(inputDir, `items-${String(index).padStart(2, '0')}.json`), `${JSON.stringify(bucket, null, 1)}\n`)
})

const byVoice = items.reduce((acc, item) => {
  acc[item.voice] = (acc[item.voice] || 0) + 1
  return acc
}, {})
console.log(JSON.stringify({ total: items.length, workers: WORKERS, perPart: buckets.map(b => b.length), byVoice }, null, 2))
