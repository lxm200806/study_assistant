#!/usr/bin/env node
/**
 * 以 Kaikki 英文词典为基准，检查当前单字和词组能否在 Kaikki 中找到。
 *
 * 判定：
 * - Kaikki 顶层 word 命中：direct；
 * - 仅作为某个条目的 forms[].form 命中：form；
 * - 两者都未命中：写入单独的精简清单，等待复核或清理。
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const SERVER_DIR = path.resolve(SCRIPT_DIR, '../..')
const REPO_ROOT = path.resolve(SERVER_DIR, '..')
const SENSES_DIR = path.join(SERVER_DIR, 'data', 'build', 'english', 'senses')
const DEFAULT_CIDIAN_DIR = path.resolve(REPO_ROOT, '..', 'cidian')
const DEFAULT_KAIKKI = path.join(DEFAULT_CIDIAN_DIR, 'kaikki', 'kaikki.org-dictionary-English.jsonl')
const DEFAULT_CACHE = path.join(SERVER_DIR, 'tmp', 'kaikki-coverage-cache.json')
const CACHE_VERSION = 1

function parseArgs(argv) {
  const out = {}
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) continue
    if (arg.includes('=')) {
      const eq = arg.indexOf('=')
      out[arg.slice(2, eq)] = arg.slice(eq + 1)
    } else if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
      out[arg.slice(2)] = argv[++i]
    } else {
      out[arg.slice(2)] = true
    }
  }
  return out
}

const args = parseArgs(process.argv)
const cidianDir = path.resolve(String(args.cidian || DEFAULT_CIDIAN_DIR))
const kaikkiPath = path.resolve(String(args.kaikki || path.join(cidianDir, 'kaikki', 'kaikki.org-dictionary-English.jsonl')))
const cachePath = path.resolve(String(args.cache || DEFAULT_CACHE))
const noCache = args['no-cache'] === true

function normalizeTerm(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2018\u2019`]/g, "'")
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
}

function walkJson(dir) {
  const files = []
  if (!fs.existsSync(dir)) return files
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walkJson(full))
    else if (entry.isFile() && entry.name.endsWith('.json')) files.push(full)
  }
  return files
}

function loadTerms(kind) {
  const refs = new Map()
  const dir = path.join(SENSES_DIR, kind)
  for (const file of walkJson(dir)) {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    for (const [term, entry] of Object.entries(data)) {
      const normalized = normalizeTerm(term)
      if (!normalized) continue
      const meaning = Array.isArray(entry?.meanings)
        ? entry.meanings.find(item => String(item?.meaning?.zh || '').trim())
        : null
      const item = {
        term,
        gloss: String(meaning?.meaning?.zh || '').trim(),
        meaningCount: Array.isArray(entry?.meanings) ? entry.meanings.length : 0
      }
      if (!refs.has(normalized)) refs.set(normalized, [])
      refs.get(normalized).push(item)
    }
  }
  return refs
}

function addLookup(lookup, refs, kind) {
  for (const normalized of refs.keys()) {
    let list = lookup.get(normalized)
    if (!list) {
      list = []
      lookup.set(normalized, list)
    }
    list.push(kind)
  }
}

async function scanKaikki(termLookup) {
  const stat = fs.statSync(kaikkiPath)
  const terms = [...termLookup.keys()].sort()
  const termHash = crypto.createHash('sha256').update(terms.join('\n')).digest('hex')

  if (!noCache && fs.existsSync(cachePath)) {
    try {
      const cache = JSON.parse(fs.readFileSync(cachePath, 'utf8'))
      if (
        cache.version === CACHE_VERSION &&
        cache.termHash === termHash &&
        cache.sourceSize === stat.size &&
        Math.abs(Number(cache.sourceMtimeMs) - stat.mtimeMs) < 1
      ) {
        console.log(`Kaikki: 使用缓存 ${cachePath}`)
        return new Map(cache.present || [])
      }
    } catch {
      // 缓存不兼容时重新扫描。
    }
  }

  console.log(`Kaikki: 流式检查 ${path.relative(REPO_ROOT, kaikkiPath)} …`)
  const present = new Map()
  const mark = (raw, bit) => {
    const normalized = normalizeTerm(raw)
    if (!normalized || !termLookup.has(normalized)) return
    present.set(normalized, (present.get(normalized) || 0) | bit)
  }
  const rl = readline.createInterface({
    input: fs.createReadStream(kaikkiPath, { encoding: 'utf8', highWaterMark: 1024 * 1024 }),
    crlfDelay: Infinity
  })
  let lines = 0
  for await (const line of rl) {
    lines += 1
    if (!line.includes('"word"')) continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    mark(entry.word, 1)
    if (Array.isArray(entry.forms)) {
      for (const form of entry.forms) {
        if (form && typeof form === 'object') mark(form.form, 2)
      }
    }
    if (lines % 250000 === 0) console.log(`  Kaikki ${lines.toLocaleString()} 行`)
  }

  console.log(`Kaikki: 扫描完成 ${lines.toLocaleString()} 行，命中当前词条 ${present.size} 个`)
  if (!noCache) {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true })
    fs.writeFileSync(cachePath, JSON.stringify({
      version: CACHE_VERSION,
      termHash,
      sourceSize: stat.size,
      sourceMtimeMs: stat.mtimeMs,
      present: [...present]
    }))
  }
  return present
}

function writeJsonl(file, rows) {
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, rows.map(row => JSON.stringify(row)).join('\n') + (rows.length ? '\n' : ''))
  fs.renameSync(tmp, file)
}

function summarize(kind, refs, present) {
  const missing = []
  let direct = 0
  let formOnly = 0
  let both = 0
  for (const [normalized, items] of refs) {
    const mask = present.get(normalized) || 0
    if (mask & 1) direct += 1
    if (mask & 2) formOnly += 1
    if (mask === 3) both += 1
    if (mask === 0) {
      for (const item of items) missing.push(item)
    }
  }
  missing.sort((a, b) => a.term.localeCompare(b.term, 'en'))
  const file = path.join(
    SENSES_DIR,
    kind === 'words' ? 'kaikki-missing-words.jsonl' : 'kaikki-missing-phrases.jsonl'
  )
  writeJsonl(file, missing)
  return { kind, total: refs.size, direct, formOnly, both, missing: missing.length, file }
}

async function main() {
  if (!fs.existsSync(kaikkiPath)) throw new Error(`找不到 Kaikki: ${kaikkiPath}`)
  const wordRefs = loadTerms('words')
  const phraseRefs = loadTerms('phrases')
  const lookup = new Map()
  addLookup(lookup, wordRefs, 'words')
  addLookup(lookup, phraseRefs, 'phrases')
  const present = await scanKaikki(lookup)
  const rows = [
    summarize('words', wordRefs, present),
    summarize('phrases', phraseRefs, present)
  ]
  for (const row of rows) {
    console.log(
      `${row.kind}: 共 ${row.total}，顶层命中 ${row.direct}，词形命中 ${row.formOnly}，` +
      `两者均有 ${row.both}，Kaikki 未找到 ${row.missing}`
    )
    console.log(`  输出 ${path.relative(REPO_ROOT, row.file)}`)
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
