import fs from 'fs'
import path from 'path'
import { ENGLISH_RUNTIME, ENGLISH_SENSES_BUILD, ENGLISH_SENSES_RUNTIME } from '../paths'
import { entryKindOf } from '../../utils/word-kind'
import { TtlCache } from '../../utils/ttl-cache'
import type { CefrLevel, ContentType, EntryKind, TopicCategory } from './types'

/** pending = 待校验；llm = 大模型已校验；verified = 人工已校验 */
export type LexiconStatus = 'pending' | 'llm' | 'verified'
export type SentenceRole = 'basic' | 'ext'

export function normalizeLexiconStatus(raw: unknown): LexiconStatus {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
  if (s === 'verified' || s === 'v' || s === 'human') return 'verified'
  if (s === 'llm' || s === 'ai') return 'llm'
  return 'pending'
}

export interface BilingualText {
  zh?: string
  en?: string
}

/** uk/us 分写；不分时用 g（通用） */
export interface PhoneticSet {
  uk?: string
  us?: string
  g?: string
}

export interface LexiconSentence {
  en: string
  zh?: string
  role: SentenceRole
  /** 这句按哪个级别写的；默认同词的 level */
  level?: string
}

export interface LexiconMeaning {
  pos?: string
  meaning: BilingualText
  sentences: LexiconSentence[]
}

/** 全局词典条目（磁盘存储形态） */
export interface GlobalSense {
  /** 单词 / 短语（按拼写是否含空白区分） */
  kind?: EntryKind
  meanings: LexiconMeaning[]
  phonetic?: PhoneticSet
  topic?: TopicCategory | string
  /** 词的级别 A1–C2（原 cefr） */
  level?: CefrLevel | string
  contentType?: ContentType | string
  status: LexiconStatus
  origin?: string
}

/** 已通过校验（LLM 或人工），导入/重建时勿覆盖 */
export function isLexiconSettled(entry: GlobalSense | undefined): boolean {
  return entry?.status === 'verified' || entry?.status === 'llm'
}

/** 给建书/同步用的扁平视图（兼容旧调用） */
export interface FlatSenseView {
  meaning: string
  englishMeaning: string
  phonetic: string
  phoneticUk?: string
  phoneticUs?: string
  exampleSentence: string
  exampleSentenceZh?: string
  examExample?: string
  examExampleZh?: string
  topic?: string
  cefr?: string
  contentType?: string
  pos?: string
  status: LexiconStatus
  origin?: string
}

/** 旧单文件（迁移后可删） */
const LEGACY_SENSES_PATH = path.join(ENGLISH_RUNTIME, 'senses.json')
/** 字母分片目录：a.json … z.json + _.json（非字母开头） */
const SENSES_DIR = ENGLISH_SENSES_RUNTIME
/** 源词典目录（脚本读写）：npm run cidian:build 从它筛出发布包 */
const SENSES_SOURCE_DIR = ENGLISH_SENSES_BUILD

let runtimeCached: Record<string, GlobalSense> | null = null
/** 维护脚本读取完整源词典时的缓存；与 runtime 发布包严格分离 */
let sourceCached: Record<string, GlobalSense> | null = null
/** 源词条当前所在文件；用于增量写与删除词条时定位原文件 */
let sourcePathByWord: Map<string, string> | null = null
/** runtime 分片落盘后自增，作为词头缓存键的一部分，使旧结果失效 */
let sensesRevision = 0
/** 词头结果缓存：loadSenseHeads 按 revision+limit 命中，避免每次请求重解析分片 */
const headsCache = new TtlCache<string, Array<{ word: string; sense: GlobalSense }>>(5 * 60_000, 64)

export function sensesFilePath(): string {
  return fs.existsSync(SENSES_SOURCE_DIR) ? SENSES_SOURCE_DIR : LEGACY_SENSES_PATH
}

export function sensesDirPath(): string {
  return SENSES_DIR
}

export function sensesSourceDirPath(): string {
  return SENSES_SOURCE_DIR
}

export function clearSensesCache() {
  runtimeCached = null
  sourceCached = null
  sourcePathByWord = null
  headsCache.clear()
}

export type SenseSourceCategory = 'words' | 'phrases' | 'letters'
export const SENSE_SOURCE_CATEGORIES = ['words', 'phrases', 'letters'] as const
export const SENSE_SOURCE_CHUNK_MAX = 500
const LETTERS_SOURCE_FILE = 'letters.json'
const SHARD_FILE_RE = /^[a-z_]\.json$/i
const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** 词 → 源词典分类：单字母 / 词组 / 单词（标点等其余单字符归入 words）。 */
export function senseCategoryOf(word: string): SenseSourceCategory {
  const value = word.trim().toLowerCase()
  if (/^[a-z]$/.test(value)) return 'letters'
  if (/\s/.test(value)) return 'phrases'
  return 'words'
}

/** 词 → 分片键：a–z，其它归 _ */
export function senseShardKey(word: string): string {
  const ch = word.trim().toLowerCase().charAt(0)
  if (ch >= 'a' && ch <= 'z') return ch
  return '_'
}

function sourcePrefixLetters(word: string): string {
  const letters = word
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z]/g, '')
  return letters || '_'
}

function sourceFolderKey(word: string): string {
  const first = word.trim().toLowerCase().charAt(0)
  return first >= 'a' && first <= 'z' ? first : '_'
}

function sourceChunkFilePath(
  category: Exclude<SenseSourceCategory, 'letters'>,
  folder: string,
  prefix: string,
  dir: string
): string {
  const leaf = prefix || '_'
  const safeSegment = (segment: string): string =>
    WINDOWS_RESERVED_NAME_RE.test(segment) ? `${segment}_` : segment
  const parts = [dir, category, safeSegment(folder)]
  const directories: string[] = []
  for (let length = 1; length < leaf.length; length += 1) {
    directories.push(leaf.slice(0, length))
  }
  if (folder !== '_' && directories[0] === folder) directories.shift()
  parts.push(...directories.map(safeSegment), `${safeSegment(leaf)}.json`)
  return path.join(...parts)
}

export function senseShardPath(
  prefix: string,
  dir: string = SENSES_SOURCE_DIR,
  category: SenseSourceCategory = 'words'
): string {
  if (category === 'letters') return path.join(dir, 'letters', LETTERS_SOURCE_FILE)
  const leaf = prefix.trim().toLowerCase() || '_'
  const folder = leaf.charAt(0) >= 'a' && leaf.charAt(0) <= 'z' ? leaf.charAt(0) : '_'
  return sourceChunkFilePath(category, folder, leaf, dir)
}

function hasCategorizedSource(dir: string): boolean {
  return SENSE_SOURCE_CATEGORIES.some(category => fs.existsSync(path.join(dir, category)))
}

function walkJsonFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walkJsonFiles(full, out)
    else if (entry.isFile() && entry.name.endsWith('.json')) out.push(full)
  }
  return out
}

/** 默认列出源词典（build 层）的分类分片；读取运行时发布包时显式传入 sensesDirPath() */
export function listShardFiles(dir: string = SENSES_SOURCE_DIR): string[] {
  if (!fs.existsSync(dir)) return []
  if (!hasCategorizedSource(dir)) {
    return fs
      .readdirSync(dir)
      .filter(name => SHARD_FILE_RE.test(name))
      .sort()
      .map(name => path.join(dir, name))
  }
  const files: string[] = []
  for (const category of ['words', 'phrases'] as const) {
    walkJsonFiles(path.join(dir, category), files)
  }
  const lettersFile = path.join(dir, 'letters', LETTERS_SOURCE_FILE)
  if (fs.existsSync(lettersFile)) files.push(lettersFile)
  return files
}

function readShardFile(file: string): Record<string, GlobalSense> {
  const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, unknown>
  const out: Record<string, GlobalSense> = {}
  for (const [key, value] of Object.entries(raw)) {
    const word = key.trim().toLowerCase()
    if (!word) continue
    const entry = normalizeSenseEntry(value)
    entry.kind = entryKindOf(word)
    out[word] = entry
  }
  return out
}

/** 按路径读取一个源分片；与运行时发布包读取共用同一套归一逻辑 */
export function readSourceShardFile(file: string): Record<string, GlobalSense> {
  return readShardFile(file)
}

/**
 * 源词典写缩进 JSON 方便人工维护；运行时发布包写紧凑 JSON 控制体积。
 * kind 由拼写现算，pos 归一到规范词性，都不逐条重复存盘。
 */
function writeJsonShard(file: string, entries: Record<string, GlobalSense>, pretty = false) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const sorted: Record<string, GlobalSense> = {}
  for (const key of Object.keys(entries).sort()) {
    const entry = normalizeSenseEntry(entries[key])
    // kind 完全由拼写派生，读取时再算入内存，避免在词典里重复存储。
    delete entry.kind
    for (const block of entry.meanings) {
      if (block.pos) block.pos = normalizePos(block.pos)
    }
    sorted[key] = entry
  }
  fs.writeFileSync(file, `${JSON.stringify(sorted, null, pretty ? 2 : undefined)}\n`)
}

export interface SourceSensePlan {
  wordPaths: Map<string, string>
  files: Map<string, Record<string, GlobalSense>>
}

/**
 * 计算源词典的字母前缀分片路径。
 * 人工查词时按拼写前缀逐层进入；单个前缀超过 500 条才继续增加一层。
 */
export function planSourceSenseFiles(
  map: Record<string, GlobalSense>,
  dir: string = SENSES_SOURCE_DIR
): SourceSensePlan {
  const wordPaths = new Map<string, string>()
  const files = new Map<string, Record<string, GlobalSense>>()
  const normalized: Record<string, GlobalSense> = {}
  for (const [rawKey, value] of Object.entries(map)) {
    const word = rawKey.trim().toLowerCase()
    if (word) normalized[word] = value
  }

  for (const category of ['words', 'phrases'] as const) {
    const byFolder = new Map<string, string[]>()
    for (const word of Object.keys(normalized)) {
      if (senseCategoryOf(word) !== category) continue
      const folder = sourceFolderKey(word)
      const list = byFolder.get(folder)
      if (list) list.push(word)
      else byFolder.set(folder, [word])
    }

    const assignLeaf = (folder: string, prefix: string, words: string[]): void => {
      const file = path.resolve(sourceChunkFilePath(category, folder, prefix, dir))
      const entries: Record<string, GlobalSense> = {}
      for (const word of words) {
        entries[word] = normalized[word]
        wordPaths.set(word, file)
      }
      files.set(file, entries)
    }

    const split = (folder: string, prefix: string, words: string[]): void => {
      if (words.length <= SENSE_SOURCE_CHUNK_MAX || prefix.endsWith('_')) {
        assignLeaf(folder, prefix, words)
        return
      }
      const subgroups = new Map<string, string[]>()
      for (const word of words) {
        const next = sourcePrefixLetters(word).charAt(prefix.length) || '_'
        const key = `${prefix}${next}`
        const list = subgroups.get(key)
        if (list) list.push(word)
        else subgroups.set(key, [word])
      }
      for (const [key, list] of [...subgroups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        split(folder, key, list)
      }
    }

    for (const [folder, words] of [...byFolder.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const initial = folder === '_' ? '' : folder
      if (words.length <= SENSE_SOURCE_CHUNK_MAX) assignLeaf(folder, initial || '_', words)
      else split(folder, initial, words)
    }
  }

  const lettersEntries: Record<string, GlobalSense> = {}
  for (const word of Object.keys(normalized)) {
    if (senseCategoryOf(word) === 'letters') lettersEntries[word] = normalized[word]
  }
  if (Object.keys(lettersEntries).length) {
    const file = path.resolve(dir, 'letters', LETTERS_SOURCE_FILE)
    files.set(file, lettersEntries)
    for (const word of Object.keys(lettersEntries)) wordPaths.set(word, file)
  }

  return { wordPaths, files }
}

function removeEmptyDirs(dir: string, keepRoot = true): void {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) removeEmptyDirs(path.join(dir, entry.name), false)
  }
  if (!keepRoot && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir)
}

/** 全量写源词典：words/、phrases/ 按拼写前缀拆分，letters/letters.json 汇总单字母。 */
function writeSourceSensesFull(map: Record<string, GlobalSense>, dir: string = SENSES_SOURCE_DIR): void {
  const plan = planSourceSenseFiles(map, dir)
  const expected = new Set<string>()
  fs.mkdirSync(dir, { recursive: true })
  for (const [file, entries] of plan.files) {
    writeJsonShard(file, entries, true)
    expected.add(path.resolve(file))
  }

  for (const category of ['words', 'phrases'] as const) {
    const categoryDir = path.join(dir, category)
    for (const file of walkJsonFiles(categoryDir)) {
      if (!expected.has(path.resolve(file))) fs.rmSync(file, { force: true })
    }
    removeEmptyDirs(categoryDir)
  }
  const lettersFile = path.resolve(dir, 'letters', LETTERS_SOURCE_FILE)
  if (!expected.has(lettersFile)) fs.rmSync(lettersFile, { force: true })

  // 旧版扁平分片已迁到分类目录，全量写时顺手清掉。
  for (const name of fs.readdirSync(dir)) {
    if (!SHARD_FILE_RE.test(name)) continue
    fs.rmSync(path.join(dir, name), { force: true })
  }
  sourceCached = null
  sourcePathByWord = new Map(plan.wordPaths)
}

/** 增量写源词典；普通修改只重写对应前缀文件，分片结构变化时才全量重排。 */
function writeSourceSensesPartial(
  map: Record<string, GlobalSense>,
  changed: Iterable<string>,
  dir: string = SENSES_SOURCE_DIR
): void {
  const plan = planSourceSenseFiles(map, dir)
  const existingPaths = sourcePathByWord
  if (existingPaths?.size) {
    for (const [word, file] of plan.wordPaths) {
      const previous = existingPaths.get(word)
      if (previous && path.resolve(previous) !== path.resolve(file)) {
        writeSourceSensesFull(map, dir)
        return
      }
    }
  }

  const targets = new Set<string>()
  for (const raw of changed) {
    const word = String(raw || '').trim().toLowerCase()
    if (!word) continue
    const target = plan.wordPaths.get(word) || existingPaths?.get(word)
    if (target) targets.add(path.resolve(target))
  }
  for (const file of targets) {
    const entries = plan.files.get(file)
    if (entries && Object.keys(entries).length) writeJsonShard(file, entries, true)
    else fs.rmSync(file, { force: true })
  }
  if (existingPaths) {
    for (const word of Object.keys(map)) {
      const key = word.trim().toLowerCase()
      const file = plan.wordPaths.get(key)
      if (file) existingPaths.set(key, file)
      else existingPaths.delete(key)
    }
  }
  sourceCached = null
}

/** 把旧 senses.json 拆进分类源分片；若分类目录已有文件则跳过 */
export function migrateSensesToShards(opts: { force?: boolean } = {}): {
  shards: number
  words: number
  from: string
} {
  const existing = listShardFiles()
  if (existing.length && !opts.force) {
    let words = 0
    for (const file of existing) {
      words += Object.keys(JSON.parse(fs.readFileSync(file, 'utf-8'))).length
    }
    return { shards: existing.length, words, from: SENSES_SOURCE_DIR }
  }
  if (!fs.existsSync(LEGACY_SENSES_PATH)) {
    fs.mkdirSync(SENSES_SOURCE_DIR, { recursive: true })
    return { shards: 0, words: 0, from: 'empty' }
  }
  const raw = JSON.parse(fs.readFileSync(LEGACY_SENSES_PATH, 'utf-8')) as Record<string, unknown>
  const normalized: Record<string, GlobalSense> = {}
  for (const [key, value] of Object.entries(raw)) {
    const word = key.trim().toLowerCase()
    if (word) normalized[word] = normalizeSenseEntry(value)
  }
  writeSourceSensesFull(normalized)
  clearSensesCache()
  return {
    shards: listShardFiles().length,
    words: Object.keys(raw).length,
    from: LEGACY_SENSES_PATH
  }
}

function trimStr(v: unknown): string {
  return String(v ?? '').trim()
}

/**
 * 词性写法归一。词典里同一个词性有 71 种拼法（phr. / phrase / phr、
 * n / n.、vi. / vt. 各存一份）。词性只用于展示，义项身份由 senseKey 决定，
 * 因此可以安全折叠到规范形式；未命中的写法原样保留。
 */
const POS_CANONICAL: Record<string, string> = {
  phrase: 'phr.',
  phr: 'phr.',
  'ph.': 'phr.',
  'v.phr.': 'phr. v.',
  'v. phrase': 'phr. v.',
  'v.-ing phrase': 'v.-ing',
  'modal phrase': 'modal v.',
  'modal phr.': 'modal v.',
  'prep. phrase': 'prep. phr.',
  'quantifier phrase': 'quantifier',
  abbr: 'abbr.',
  num: 'num.',
  adj: 'adj.',
  n: 'n.',
  'vt.': 'v.',
  'vi.': 'v.',
  'suf.': 'suffix',
  'pref.': 'prefix',
  int: 'interj.',
  'expr.': 'interj.',
  excl: 'interj.',
  'excl.': 'interj.',
}

/** 归一词性写法；空值原样返回 */
export function normalizePos(raw: string | undefined): string | undefined {
  const value = trimStr(raw)
  if (!value) return raw
  return POS_CANONICAL[value] || value
}

function bilingual(zh?: string, en?: string): BilingualText {
  const out: BilingualText = {}
  if (trimStr(zh)) out.zh = trimStr(zh)
  if (trimStr(en)) out.en = trimStr(en)
  return out
}

function normalizeSentence(raw: any): LexiconSentence | null {
  const en = trimStr(raw?.en || raw?.exampleSentence || '')
  if (!en) return null
  const role: SentenceRole = raw?.role === 'ext' || raw?.role === 'exam' ? 'ext' : 'basic'
  const s: LexiconSentence = { en, role }
  const zh = trimStr(raw?.zh || raw?.exampleSentenceZh || '')
  if (zh) s.zh = zh
  if (trimStr(raw?.level)) s.level = trimStr(raw.level)
  return s
}

function normalizeMeaningBlock(raw: any): LexiconMeaning | null {
  if (!raw || typeof raw !== 'object') return null
  const meaningObj =
    raw.meaning && typeof raw.meaning === 'object' && !Array.isArray(raw.meaning)
      ? bilingual(raw.meaning.zh, raw.meaning.en)
      : bilingual(raw.zh || raw.meaning, raw.en || raw.englishMeaning)
  if (!meaningObj.zh && !meaningObj.en) return null

  const sentences: LexiconSentence[] = []
  // LLM 偶尔把 sentences 嵌在 meaning 里；兼容这种写法
  const sentenceSource = Array.isArray(raw.sentences)
    ? raw.sentences
    : Array.isArray(raw.meaning?.sentences)
      ? raw.meaning.sentences
      : []
  for (const item of sentenceSource) {
    const s = normalizeSentence(item)
    if (s) sentences.push(s)
  }
  const block: LexiconMeaning = { meaning: meaningObj, sentences }
  if (trimStr(raw.pos)) block.pos = trimStr(raw.pos)
  return block
}

/** 旧扁平 → 新结构；也接受已是新结构的对象 */
export function normalizeSenseEntry(raw: any): GlobalSense {
  if (!raw || typeof raw !== 'object') {
    return { meanings: [], status: 'pending' }
  }

  // 已是新结构
  if (Array.isArray(raw.meanings)) {
    const meanings: LexiconMeaning[] = []
    for (const m of raw.meanings) {
      const block = normalizeMeaningBlock(m)
      if (block) meanings.push(block)
    }
    const phonetic = normalizePhonetic(raw.phonetic)
    const status = normalizeLexiconStatus(raw.status)
    const out: GlobalSense = { meanings, status }
    if (raw.kind === 'word' || raw.kind === 'phrase') out.kind = raw.kind
    if (phonetic) out.phonetic = phonetic
    if (trimStr(raw.topic)) out.topic = trimStr(raw.topic)
    if (trimStr(raw.level || raw.cefr)) out.level = trimStr(raw.level || raw.cefr)
    if (trimStr(raw.contentType)) out.contentType = trimStr(raw.contentType)
    if (trimStr(raw.origin)) out.origin = trimStr(raw.origin)
    return out
  }

  // 旧扁平
  const meaning = bilingual(raw.meaning, raw.englishMeaning)
  const sentences: LexiconSentence[] = []
  const basic = normalizeSentence({
    en: raw.exampleSentence,
    zh: raw.exampleSentenceZh,
    role: 'basic'
  })
  if (basic) sentences.push(basic)
  if (Array.isArray(raw.exampleSentences)) {
    for (const en of raw.exampleSentences) {
      const s = normalizeSentence({ en, role: 'basic' })
      if (s && !sentences.some(x => x.en === s.en)) sentences.push(s)
    }
  }
  const ext = normalizeSentence({
    en: raw.examExample,
    zh: raw.examExampleZh,
    role: 'ext'
  })
  if (ext) sentences.push(ext)

  const meanings: LexiconMeaning[] = []
  if (meaning.zh || meaning.en || sentences.length) {
    const block: LexiconMeaning = { meaning, sentences }
    if (trimStr(raw.pos)) block.pos = trimStr(raw.pos)
    meanings.push(block)
  }

  const phonetic =
    normalizePhonetic(raw.phonetic) ||
    (trimStr(raw.phonetic) ? { g: trimStr(raw.phonetic) } : undefined)

  const status = normalizeLexiconStatus(raw.status)
  const out: GlobalSense = { meanings, status }
  if (raw.kind === 'word' || raw.kind === 'phrase') out.kind = raw.kind
  if (phonetic) out.phonetic = phonetic
  if (trimStr(raw.topic)) out.topic = trimStr(raw.topic)
  if (trimStr(raw.level || raw.cefr)) out.level = trimStr(raw.level || raw.cefr)
  if (trimStr(raw.contentType)) out.contentType = trimStr(raw.contentType)
  if (trimStr(raw.origin)) out.origin = trimStr(raw.origin)
  return out
}

function normalizePhonetic(raw: unknown): PhoneticSet | undefined {
  if (!raw) return undefined
  if (typeof raw === 'string') {
    const g = trimStr(raw)
    return g ? { g } : undefined
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>
    const ph: PhoneticSet = {}
    if (trimStr(o.uk)) ph.uk = trimStr(o.uk)
    if (trimStr(o.us)) ph.us = trimStr(o.us)
    if (trimStr(o.g)) ph.g = trimStr(o.g)
    // 英美音标完全相同时折叠成通用 g，避免无意义重复
    if (ph.uk && ph.us && ph.uk === ph.us && (!ph.g || ph.g === ph.uk)) {
      return { g: ph.uk }
    }
    // g + 单边口音：把 g 视为另一侧的默认音标，规范成 uk/us 对
    if (ph.g && !ph.uk && ph.us) {
      if (ph.g === ph.us) return { g: ph.g }
      ph.uk = ph.g
      delete ph.g
    } else if (ph.g && !ph.us && ph.uk) {
      if (ph.g === ph.uk) return { g: ph.g }
      ph.us = ph.g
      delete ph.g
    }
    return ph.uk || ph.us || ph.g ? ph : undefined
  }
  return undefined
}

export function primaryPhonetic(ph?: PhoneticSet): string {
  if (!ph) return ''
  return trimStr(ph.g || ph.uk || ph.us)
}

export function asFlatSense(entry: GlobalSense | undefined): FlatSenseView {
  if (!entry) {
    return {
      meaning: '',
      englishMeaning: '',
      phonetic: '',
      exampleSentence: '',
      status: 'pending'
    }
  }
  const m0 = entry.meanings[0]
  const basic = m0?.sentences.find(s => s.role === 'basic') || m0?.sentences[0]
  const ext = m0?.sentences.find(s => s.role === 'ext')
  const flat: FlatSenseView = {
    meaning: trimStr(m0?.meaning?.zh),
    englishMeaning: trimStr(m0?.meaning?.en),
    phonetic: primaryPhonetic(entry.phonetic),
    exampleSentence: trimStr(basic?.en),
    status: normalizeLexiconStatus(entry.status)
  }
  if (entry.phonetic?.uk) flat.phoneticUk = entry.phonetic.uk
  if (entry.phonetic?.us) flat.phoneticUs = entry.phonetic.us
  if (basic?.zh) flat.exampleSentenceZh = basic.zh
  if (ext?.en) flat.examExample = ext.en
  if (ext?.zh) flat.examExampleZh = ext.zh
  if (entry.topic) flat.topic = String(entry.topic)
  if (entry.level) flat.cefr = String(entry.level)
  if (entry.contentType) flat.contentType = String(entry.contentType)
  if (m0?.pos) flat.pos = m0.pos
  if (entry.origin) flat.origin = entry.origin
  return flat
}

/** 从扁平字段拼一条全局词条（导入/缺词写入用） */
export function buildSenseFromFlat(partial: Partial<FlatSenseView> & { pos?: string }): GlobalSense {
  return normalizeSenseEntry({
    meaning: partial.meaning,
    englishMeaning: partial.englishMeaning,
    phonetic: partial.phoneticUk || partial.phoneticUs
      ? { uk: partial.phoneticUk, us: partial.phoneticUs, g: partial.phonetic }
      : partial.phonetic,
    exampleSentence: partial.exampleSentence,
    exampleSentenceZh: partial.exampleSentenceZh,
    examExample: partial.examExample,
    examExampleZh: partial.examExampleZh,
    topic: partial.topic,
    cefr: partial.cefr,
    contentType: partial.contentType,
    pos: partial.pos,
    status: partial.status || 'pending',
    origin: partial.origin
  })
}

/** @deprecated 兼容旧名；内部转成新结构 */
export function senseWithExamples(
  sense: Partial<FlatSenseView> & { examples?: string[]; exampleSentences?: string[] }
): GlobalSense {
  const examples = [
    ...(sense.exampleSentence ? [sense.exampleSentence] : []),
    ...(sense.exampleSentences || []),
    ...(sense.examples || [])
  ]
    .map(s => s.trim())
    .filter(Boolean)
  return buildSenseFromFlat({
    ...sense,
    exampleSentence: examples[0] || sense.exampleSentence,
    examExample: sense.examExample || (examples.length > 1 ? examples[1] : undefined)
  })
}

/**
 * 按字母分片顺序只读到够 limit 个词为止，再取字典序前 limit 个。
 *
 * 结果按 limit 缓存：`/api/vocab/maps/global` 默认 limit=20000，未缓存时每次请求
 * 都要重解析分片（约 300ms）。落盘后 sensesRevision 自增使缓存失效，
 * 因此仍保留“小 limit 不读完整目录”的短路，只是不再重复付解析代价。
 */
export function loadSenseHeads(limit: number): Array<{ word: string; sense: GlobalSense }> {
  const cap = Math.max(1, limit)
  const cacheKey = `${sensesRevision}:${cap}`
  const hit = headsCache.get(cacheKey)
  if (hit) return hit
  const files = listShardFiles(SENSES_DIR).sort((left, right) => path.basename(left).localeCompare(path.basename(right)))
  const collected: Record<string, GlobalSense> = {}
  for (const file of files) {
    Object.assign(collected, readShardFile(file))
    if (Object.keys(collected).length >= cap) break
  }
  const heads = Object.keys(collected)
    .sort()
    .slice(0, cap)
    .map(word => ({ word, sense: collected[word] }))
  headsCache.set(cacheKey, heads)
  return heads
}

export function loadGlobalSenses(): Record<string, GlobalSense> {
  if (runtimeCached) return runtimeCached

  const files = listShardFiles(SENSES_DIR)

  const normalized: Record<string, GlobalSense> = {}
  if (files.length) {
    for (const file of files) {
      Object.assign(normalized, readShardFile(file))
    }
  } else if (fs.existsSync(LEGACY_SENSES_PATH)) {
    const raw = JSON.parse(fs.readFileSync(LEGACY_SENSES_PATH, 'utf-8')) as Record<string, unknown>
    for (const [key, value] of Object.entries(raw)) {
      const word = key.trim().toLowerCase()
      if (!word) continue
      const entry = normalizeSenseEntry(value)
      entry.kind = entryKindOf(word)
      normalized[word] = entry
    }
  }

  runtimeCached = normalized
  return runtimeCached
}

/**
 * 读取完整源词典（build 层）。只供离线维护脚本使用；服务端请使用 loadGlobalSenses()，
 * 它只加载已发布的 runtime 子集，避免把 10 万条源词全部放进运行内存。
 */
export function loadSourceSenses(): Record<string, GlobalSense> {
  if (sourceCached) return sourceCached

  let files = listShardFiles(SENSES_SOURCE_DIR)
  if (!files.length && fs.existsSync(LEGACY_SENSES_PATH)) {
    migrateSensesToShards()
    files = listShardFiles(SENSES_SOURCE_DIR)
  }

  const normalized: Record<string, GlobalSense> = {}
  const paths = new Map<string, string>()
  for (const file of files) {
    const entries = readShardFile(file)
    for (const word of Object.keys(entries)) paths.set(word, file)
    Object.assign(normalized, entries)
  }
  sourceCached = normalized
  sourcePathByWord = paths
  return sourceCached
}

/**
 * 从指定的 build 风格分片目录读取词典（如 senses_export），不使用默认完整词典缓存。
 * 目录需包含 words/、phrases/，可选 letters/ 与 phonics/。
 */
export function loadSensesFromDirectory(dir: string): Record<string, GlobalSense> {
  const files = listShardFiles(dir)
  const normalized: Record<string, GlobalSense> = {}
  for (const file of files) Object.assign(normalized, readShardFile(file))
  return normalized
}

/** 全量或增量落盘到分类源分片；写入后让源缓存失效，下次读取重新汇总分类目录。 */
export function saveGlobalSenses(
  map: Record<string, GlobalSense>,
  onlyShardsOrWords?: Iterable<string>,
  dir: string = SENSES_SOURCE_DIR
) {
  if (onlyShardsOrWords) {
    writeSourceSensesPartial(map, onlyShardsOrWords, dir)
  } else {
    writeSourceSensesFull(map, dir)
  }
}

/** 只重写变更过的字母分片（LLM 校验落盘用） */
export function saveGlobalSenseShards(map: Record<string, GlobalSense>, changedWords: Iterable<string>) {
  saveGlobalSenses(map, changedWords)
}

/** 写入已分桶的 runtime 发布包分片，并让运行时缓存与词头缓存立即失效。 */
export function saveRuntimeShards(buckets: Record<string, Record<string, GlobalSense>>) {
  for (const [shard, entries] of Object.entries(buckets)) {
    writeJsonShard(path.join(SENSES_DIR, `${shard}.json`), entries)
  }
  runtimeCached = null
  sensesRevision += 1
  headsCache.clear()
}

export function lookupSense(word: string): GlobalSense | undefined {
  return loadGlobalSenses()[word.trim().toLowerCase()]
}

/** 离线脚本按词查完整源词典；服务端按词查运行时词典请使用 lookupSense()。 */
export function lookupSourceSense(word: string): GlobalSense | undefined {
  return loadSourceSenses()[word.trim().toLowerCase()]
}

export function lookupSenseFlat(word: string): FlatSenseView | undefined {
  const hit = lookupSense(word)
  return hit ? asFlatSense(hit) : undefined
}

export function resolveSense(
  word: string,
  fallback: Partial<FlatSenseView> & { examples?: string[] } = {}
): FlatSenseView {
  const hit = asFlatSense(lookupSense(word))
  const fromFallback = asFlatSense(buildSenseFromFlat(fallback))
  return {
    meaning: hit.meaning || fromFallback.meaning || word,
    englishMeaning: hit.englishMeaning || fromFallback.englishMeaning || '',
    phonetic: hit.phonetic || fromFallback.phonetic || '',
    phoneticUk: hit.phoneticUk || fromFallback.phoneticUk,
    phoneticUs: hit.phoneticUs || fromFallback.phoneticUs,
    exampleSentence: hit.exampleSentence || fromFallback.exampleSentence || '',
    exampleSentenceZh: hit.exampleSentenceZh || fromFallback.exampleSentenceZh,
    examExample: hit.examExample || fromFallback.examExample,
    examExampleZh: hit.examExampleZh || fromFallback.examExampleZh,
    topic: hit.topic || fromFallback.topic,
    cefr: hit.cefr || fromFallback.cefr,
    contentType: hit.contentType || fromFallback.contentType,
    pos: hit.pos || fromFallback.pos,
    status: hit.meaning || hit.englishMeaning ? hit.status : fromFallback.status || 'pending',
    origin: hit.origin || fromFallback.origin
  }
}

export function missingLexiconFields(entry: GlobalSense | undefined): string[] {
  const flat = asFlatSense(entry)
  const missing: string[] = []
  if (!flat.meaning) missing.push('meaning.zh')
  if (!flat.englishMeaning) missing.push('meaning.en')
  if (!flat.phonetic) missing.push('phonetic')
  if (!flat.exampleSentence) missing.push('sentence.basic.en')
  if (!flat.exampleSentenceZh) missing.push('sentence.basic.zh')
  if (!flat.topic) missing.push('topic')
  return missing
}

export function isVerified(entry: GlobalSense | undefined): boolean {
  return isLexiconSettled(entry)
}
