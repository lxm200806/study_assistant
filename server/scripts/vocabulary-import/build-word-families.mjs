#!/usr/bin/env node
/**
 * 从当前 senses/words 生成词元与词族清单。
 *
 * 输出：
 * - server/data/build/english/senses/word-family-map.jsonl
 * - server/data/build/english/senses/word-family.jsonl
 *
 * 规则：
 * - 范围仅包含 senses/words 下的单词，不处理 phrases。
 * - 屈折关系优先采用 Kaikki 与 Superwords 共有的唯一候选；没有共有候选时，
 *   Kaikki 单来源候选也可采用。一个词可以同时指向多个合法词元（如 best → good / well）。
 *   来源冲突、可疑的 Superwords 单来源关系保留为待复核。
 * - 如果屈折形式本身也有一套词形变化（例如 building / left / art），
 *   不自动并入基础词，单独标记为 homograph 待复核。
 * - 词族只使用 Superwords 的明确派生关系；Kaikki 的 derived 列表会混入大量
 *   复合词并形成超大连通分量，因此不直接参与词族合并。
 * - 对两边都漏掉的带连字符屈折形式，仅在基础词存在时用后缀规则兜底；
 *   -ed / -ing 还要求基础词在当前词条中具有动词义。
 * - 无屈折或派生证据的词默认作为基础词头（sources: ["default"]）。
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const SERVER_DIR = path.resolve(SCRIPT_DIR, '../..')
const REPO_ROOT = path.resolve(SERVER_DIR, '..')
const SENSES_DIR = path.join(SERVER_DIR, 'data', 'build', 'english', 'senses')
const WORDS_DIR = path.join(SENSES_DIR, 'words')
const DEFAULT_CIDIAN_DIR = path.resolve(REPO_ROOT, '..', 'cidian')
const DEFAULT_CACHE = path.join(SERVER_DIR, 'tmp', 'kaikki-word-family-cache.json')
const CACHE_VERSION = 2

const INFLECTION_TAGS = new Set([
  'plural', 'past', 'present', 'participle', 'singular', 'third-person',
  'comparative', 'superlative', 'first-person', 'second-person', 'subjunctive'
])
const DISALLOWED_TAGS = new Set([
  'alternative', 'obsolete', 'archaic', 'misspelling', 'pronunciation-spelling',
  'nonstandard', 'eye-dialect', 'rare', 'dialectal', 'suppletive'
])
const ALLOWED_KAIKKI_POS = new Set(['noun', 'verb', 'adj', 'adv', 'det'])
const INFLECTION_LABELS = new Set([
  '复数', '过去式', '现在分词', '第三人称单数', '过去分词', '比较级', '最高级'
])
const PROTO_LABEL = '原型'
const DERIVATION_LABELS = new Set(['名词', '动词', '形容词', '副词'])

function parseArgs(argv) {
  const out = {}
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) continue
    const eq = arg.indexOf('=')
    if (eq >= 0) out[arg.slice(2, eq)] = arg.slice(eq + 1)
    else if (argv[i + 1] && !argv[i + 1].startsWith('--')) out[arg.slice(2)] = argv[++i]
    else out[arg.slice(2)] = true
  }
  return out
}

const args = parseArgs(process.argv)
const cidianDir = path.resolve(String(args.cidian || DEFAULT_CIDIAN_DIR))
const kaikkiPath = path.resolve(String(args.kaikki || path.join(cidianDir, 'kaikki', 'kaikki.org-dictionary-English.jsonl')))
const openEpdPath = path.resolve(String(args.openepd || path.join(cidianDir, 'openenglishdict', 'openepd.json')))
const superwordsPath = path.resolve(String(args.superwords || path.join(cidianDir, 'superwords', 'superwords.sqlite')))
const cachePath = path.resolve(String(args.cache || DEFAULT_CACHE))
const noCache = args['no-cache'] === true

function normalizeWord(value) {
  return String(value ?? '').trim().toLowerCase()
}

function walkJson(dir) {
  const files = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walkJson(full))
    else if (entry.isFile() && entry.name.endsWith('.json')) files.push(full)
  }
  return files
}

function loadCurrentWords() {
  const byWord = new Map()
  for (const file of walkJson(WORDS_DIR)) {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    for (const raw of Object.keys(data)) {
      const word = normalizeWord(raw)
      if (!word) continue
      if (byWord.has(word)) {
        throw new Error(`重复单词 ${word}: ${byWord.get(word).file} / ${file}`)
      }
      byWord.set(word, { file, entry: data[raw] || {} })
    }
  }
  return byWord
}

function addCandidate(map, form, base) {
  if (!form || !base || form === base || form.includes(' ') || base.includes(' ')) return
  let set = map.get(form)
  if (!set) {
    set = new Set()
    map.set(form, set)
  }
  set.add(base)
}

async function loadKaikkiCandidates(words) {
  const wordSet = new Set(words)
  const stat = fs.statSync(kaikkiPath)
  const wordSetHash = crypto.createHash('sha256').update(words.join('\n')).digest('hex')

  if (!noCache && fs.existsSync(cachePath)) {
    try {
      const cache = JSON.parse(fs.readFileSync(cachePath, 'utf8'))
      if (
        cache.version === CACHE_VERSION &&
        cache.wordSetHash === wordSetHash &&
        cache.sourceSize === stat.size &&
        Math.abs(Number(cache.sourceMtimeMs) - stat.mtimeMs) < 1
      ) {
        console.log(`Kaikki: 使用缓存 ${cachePath}（${cache.relations.length} 条词形关系）`)
        const map = new Map()
        for (const [form, base] of cache.relations) addCandidate(map, form, base)
        return map
      }
    } catch {
      // 损坏或旧格式缓存直接重扫。
    }
  }

  console.log(`Kaikki: 流式扫描 ${path.relative(REPO_ROOT, kaikkiPath)} …`)
  const relations = new Map()
  const rl = readline.createInterface({
    input: fs.createReadStream(kaikkiPath, { encoding: 'utf8', highWaterMark: 1024 * 1024 }),
    crlfDelay: Infinity
  })
  let lineCount = 0
  for await (const line of rl) {
    lineCount += 1
    if (!line.includes('"forms"') || !line.includes('"word"')) continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    const pos = String(entry.pos || '')
    if (!ALLOWED_KAIKKI_POS.has(pos)) continue
    const base = normalizeWord(entry.word)
    if (!wordSet.has(base) || base.includes(' ')) continue
    const forms = entry.forms
    if (!Array.isArray(forms)) continue
    for (const item of forms) {
      if (!item || typeof item !== 'object') continue
      const form = normalizeWord(item.form)
      if (!wordSet.has(form)) continue
      const tags = Array.isArray(item.tags) ? item.tags.map(String) : []
      if (!tags.some(tag => INFLECTION_TAGS.has(tag))) continue
      if (tags.some(tag => DISALLOWED_TAGS.has(tag))) continue
      addCandidate(relations, form, base)
    }
    if (lineCount % 250000 === 0) console.log(`  Kaikki ${lineCount.toLocaleString()} 行`)
  }

  console.log(`Kaikki: 扫描完成 ${lineCount.toLocaleString()} 行，命中 ${relations.size} 个当前单词`)
  if (!noCache) {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true })
    const cacheRelations = []
    for (const [form, bases] of relations) for (const base of bases) cacheRelations.push([form, base])
    fs.writeFileSync(cachePath, JSON.stringify({
      version: CACHE_VERSION,
      wordSetHash,
      sourceSize: stat.size,
      sourceMtimeMs: stat.mtimeMs,
      relations: cacheRelations
    }))
  }
  return relations
}

function loadSuperwords(words) {
  const wordSet = new Set(words)
  const inflections = new Map()
  const derivations = []
  const outgoingInflections = new Set()
  const db = new DatabaseSync(superwordsPath, { readOnly: true })
  let rows
  try {
    rows = db.prepare(
      "SELECT word, s_exchange FROM words WHERE s_exchange IS NOT NULL AND TRIM(s_exchange) != ''"
    ).all()
  } finally {
    db.close()
  }

  for (const row of rows) {
    const sourceWord = normalizeWord(row.word)
    if (!wordSet.has(sourceWord)) continue
    let exchange
    try {
      exchange = JSON.parse(String(row.s_exchange || '[]'))
    } catch {
      continue
    }
    if (!Array.isArray(exchange)) continue
    for (const line of exchange) {
      if (typeof line !== 'string' || !line.includes(':')) continue
      const separator = line.indexOf(':')
      const label = line.slice(0, separator).trim()
      const value = line.slice(separator + 1).trim()
      if (!value) continue
      if (label === PROTO_LABEL) {
        const lemma = normalizeWord(value)
        if (wordSet.has(lemma)) addCandidate(inflections, sourceWord, lemma)
        continue
      }
      if (INFLECTION_LABELS.has(label)) {
        for (const raw of value.split(',')) {
          const form = normalizeWord(raw)
          if (wordSet.has(form)) addCandidate(inflections, form, sourceWord)
        }
        if (value) outgoingInflections.add(sourceWord)
        continue
      }
      if (DERIVATION_LABELS.has(label)) {
        for (const raw of value.split(',')) {
          const target = normalizeWord(raw)
          if (
            wordSet.has(target) && target !== sourceWord &&
            !target.includes(' ') && !sourceWord.includes(' ')
          ) derivations.push([sourceWord, target, label])
        }
      }
    }
  }
  return { inflections, derivations, outgoingInflections }
}

function intersect(a, b) {
  const out = new Set()
  if (!a || !b) return out
  for (const value of a) if (b.has(value)) out.add(value)
  return out
}

function hasVerbSense(entry) {
  const meanings = Array.isArray(entry?.meanings) ? entry.meanings : []
  return meanings.some(item => {
    const pos = String(item?.pos || '').trim().toLowerCase()
    return pos === 'v.' || pos === 'v' || pos === 'verb' || pos === 'vt.' || pos === 'vi.'
  })
}

function buildHyphenInflectionCandidates(words, currentEntries) {
  const wordSet = new Set(words)
  const out = new Map()
  const add = (word, bases) => {
    const unique = [...new Set(bases)].filter(base => (
      base.includes('-') && !base.startsWith('-') && !base.endsWith('-') &&
      wordSet.has(base) && base !== word
    ))
    if (unique.length) out.set(word, unique)
  }
  for (const word of words) {
    if (!word.includes('-') || word.startsWith('-') || word.endsWith('-')) continue
    const bases = new Set()
    const addVerbBases = list => {
      for (const base of list) {
        if (wordSet.has(base) && hasVerbSense(currentEntries.get(base)?.entry)) bases.add(base)
      }
    }
    if (word.endsWith('ies') && word.length > 4) bases.add(`${word.slice(0, -3)}y`)
    if (word.endsWith('es') && word.length > 3) bases.add(word.slice(0, -2))
    if (word.endsWith('s') && !word.endsWith('ss') && word.length > 3) bases.add(word.slice(0, -1))
    if (word.endsWith('ed') && word.length > 3) {
      const stem = word.slice(0, -2)
      const candidates = [stem, `${stem}e`]
      if (stem.length > 3 && stem.at(-1) === stem.at(-2)) candidates.push(stem.slice(0, -1))
      addVerbBases(candidates)
    }
    if (word.endsWith('ing') && word.length > 4) {
      const stem = word.slice(0, -3)
      const candidates = [stem, `${stem}e`]
      if (stem.length > 3 && stem.at(-1) === stem.at(-2)) candidates.push(stem.slice(0, -1))
      addVerbBases(candidates)
    }
    add(word, [...bases])
  }
  return out
}

function resolveInflections(words, kaikki, superwords, outgoingInflections, hyphenRules) {
  const resolved = new Map()
  for (const word of words) {
    const k = kaikki.get(word) || new Set()
    const s = superwords.get(word) || new Set()
    const rule = hyphenRules.get(word) || []
    const shared = intersect(k, s)
    let status = 'ok'
    let lemmas = []
    let sources = []
    let candidates = []

    if (shared.size > 0) {
      lemmas = [...shared].sort()
      sources = ['kaikki', 'superwords']
    } else if (k.size > 0 && s.size > 0) {
      status = 'conflict'
      sources = ['kaikki', 'superwords']
      candidates = [...new Set([...k, ...s])].sort()
    } else if (k.size > 0) {
      lemmas = [...k].sort()
      sources = ['kaikki']
    } else if (s.size === 1) {
      // Superwords 的“原型”偶尔混入派生词或错误词头，单来源时只给建议，不自动归并。
      status = 'review'
      sources = ['superwords']
      candidates = [...s]
    } else if (s.size > 1) {
      status = 'ambiguous'
      sources = ['superwords']
      candidates = [...s].sort()
    } else if (rule.length === 1) {
      lemmas = [rule[0]]
      sources = ['hyphen-rule']
    } else if (rule.length > 1) {
      status = 'review'
      sources = ['hyphen-rule']
      candidates = rule.sort()
    } else {
      lemmas = [word]
      sources = ['default']
    }

    const linkedToOther = lemmas.length > 0 && !(lemmas.length === 1 && lemmas[0] === word)
    if (
      status === 'ok' && linkedToOther && lemmas.length === 1 &&
      outgoingInflections.has(word)
    ) {
      resolved.set(word, {
        word,
        lemma: null,
        status: 'homograph',
        sources,
        candidates: lemmas
      })
    } else if (status === 'ok') {
      resolved.set(word, {
        word,
        lemmas,
        status,
        sources
      })
    } else {
      resolved.set(word, { word, lemmas: [], status, sources, candidates })
    }
  }
  return resolved
}

function loadRanks() {
  if (!fs.existsSync(openEpdPath)) return new Map()
  const raw = JSON.parse(fs.readFileSync(openEpdPath, 'utf8'))
  const ranks = new Map()
  for (const [word, value] of Object.entries(raw)) {
    const rank = Number(value?.rarity)
    if (Number.isFinite(rank)) ranks.set(normalizeWord(word), rank)
  }
  return ranks
}

function compareFamilyHeads(a, b, ranks) {
  if (a.length !== b.length) return a.length - b.length
  const ra = ranks.has(a) ? ranks.get(a) : Number.POSITIVE_INFINITY
  const rb = ranks.has(b) ? ranks.get(b) : Number.POSITIVE_INFINITY
  if (ra !== rb) return ra - rb
  return a.localeCompare(b, 'en')
}

function buildFamilyGraph(resolved, derivations, ranks) {
  const adjacency = new Map()
  const addEdge = (a, b) => {
    if (a === b) return
    if (!adjacency.has(a)) adjacency.set(a, new Set())
    if (!adjacency.has(b)) adjacency.set(b, new Set())
    adjacency.get(a).add(b)
    adjacency.get(b).add(a)
  }
  for (const [rawA, rawB] of derivations) {
    const a = resolved.get(rawA)
    const b = resolved.get(rawB)
    if (!a || !b || a.status !== 'ok' || b.status !== 'ok') continue
    for (const lemmaA of a.lemmas) for (const lemmaB of b.lemmas) addEdge(lemmaA, lemmaB)
  }

  const familyByLemma = new Map()
  const visited = new Set()
  let multiLemmaFamilies = 0
  for (const start of adjacency.keys()) {
    if (visited.has(start)) continue
    const stack = [start]
    const component = []
    visited.add(start)
    while (stack.length) {
      const current = stack.pop()
      component.push(current)
      for (const next of adjacency.get(current) || []) {
        if (!visited.has(next)) {
          visited.add(next)
          stack.push(next)
        }
      }
    }
    const head = [...component].sort((a, b) => compareFamilyHeads(a, b, ranks))[0]
    for (const lemma of component) familyByLemma.set(lemma, head)
    if (component.length > 1) multiLemmaFamilies += 1
  }
  return { familyByLemma, multiLemmaFamilies }
}

function writeJsonl(file, rows) {
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, rows.map(row => JSON.stringify(row)).join('\n') + '\n')
  fs.renameSync(tmp, file)
}

async function main() {
  if (!fs.existsSync(WORDS_DIR)) throw new Error(`找不到单词目录: ${WORDS_DIR}`)
  if (!fs.existsSync(kaikkiPath)) throw new Error(`找不到 Kaikki: ${kaikkiPath}`)
  if (!fs.existsSync(superwordsPath)) throw new Error(`找不到 Superwords: ${superwordsPath}`)

  const current = loadCurrentWords()
  const words = [...current.keys()].sort()
  console.log(`当前单词 ${words.length} 个`)
  const kaikki = await loadKaikkiCandidates(words)
  const sw = loadSuperwords(words)
  const ranks = loadRanks()
  const hyphenRules = buildHyphenInflectionCandidates(words, current)
  const resolved = resolveInflections(
    words,
    kaikki,
    sw.inflections,
    sw.outgoingInflections,
    hyphenRules
  )
  const { familyByLemma, multiLemmaFamilies } = buildFamilyGraph(
    resolved,
    sw.derivations,
    ranks
  )

  const mapRows = []
  const families = new Map()
  const counts = { ok: 0, linked: 0, headword: 0, ambiguous: 0, conflict: 0, homograph: 0, review: 0 }
  for (const word of words) {
    const item = resolved.get(word)
    if (item.status !== 'ok') {
      counts[item.status] += 1
      mapRows.push({
        word,
        lemma: null,
        family: null,
        lemmas: [],
        families: [],
        relation: null,
        status: item.status,
        sources: item.sources,
        candidates: item.candidates
      })
      continue
    }
    const lemmaFamilyPairs = item.lemmas.map(candidateLemma => ({
      lemma: candidateLemma,
      family: familyByLemma.get(candidateLemma) || candidateLemma
    }))
    const familiesForWord = [...new Set(
      lemmaFamilyPairs.map(item => item.family)
    )].sort((a, b) => compareFamilyHeads(a, b, ranks))
    const family = familiesForWord[0]
    const lemma = lemmaFamilyPairs
      .filter(item => item.family === family)
      .sort((a, b) => compareFamilyHeads(a.lemma, b.lemma, ranks))[0].lemma
    const isLinked = !(item.lemmas.length === 1 && item.lemmas[0] === word)
    counts.ok += 1
    if (!isLinked) counts.headword += 1
    else counts.linked += 1
    mapRows.push({
      word,
      lemma,
      lemmas: item.lemmas,
      family,
      families: familiesForWord,
      relation: isLinked ? 'inflection' : 'headword',
      status: 'ok',
      sources: item.sources,
      ...(familiesForWord.length > 1 ? { shared: true } : {})
    })
    for (const lemmaName of item.lemmas) {
      const familyName = familyByLemma.get(lemmaName) || lemmaName
      let familyRow = families.get(familyName)
      if (!familyRow) {
        familyRow = { family: familyName, lemmas: new Set(), words: [] }
        families.set(familyName, familyRow)
      }
      familyRow.lemmas.add(lemmaName)
      familyRow.words.push(word)
    }
  }

  const familyRows = [...families.values()]
    .map(row => {
      const lemmas = [...row.lemmas].sort()
      const familyWords = [...new Set(row.words)].sort()
      return {
        family: row.family,
        head: row.family,
        lemmas,
        words: familyWords,
        lemmaCount: lemmas.length,
        wordCount: familyWords.length,
        status: lemmas.length > 1 ? 'multi-lemma' : 'single-lemma'
      }
    })
    .sort((a, b) => a.family.localeCompare(b.family, 'en'))

  writeJsonl(path.join(SENSES_DIR, 'word-family-map.jsonl'), mapRows)
  writeJsonl(path.join(SENSES_DIR, 'word-family.jsonl'), familyRows)

  console.log('完成:')
  console.log(`  已解析 ${counts.ok}（基础词头 ${counts.headword}，屈折归并 ${counts.linked}）`)
  console.log(
    `  待复核 ${counts.ambiguous} 个多候选，${counts.conflict} 个来源冲突，` +
    `${counts.homograph} 个同形词，${counts.review} 个单来源 Superwords 建议`
  )
  console.log(`  词族 ${familyRows.length} 个，其中多词元词族 ${multiLemmaFamilies} 个`)
  console.log(`  输出 ${path.relative(REPO_ROOT, path.join(SENSES_DIR, 'word-family-map.jsonl'))}`)
  console.log(`  输出 ${path.relative(REPO_ROOT, path.join(SENSES_DIR, 'word-family.jsonl'))}`)
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
