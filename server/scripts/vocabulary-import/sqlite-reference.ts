/**
 * 参考词库 zhiyuwords.sqlite 的纯逻辑：
 * - 词书 code ↔ SQLite 书 id 映射
 * - 词形归一 / 斜杠短语展开 / 异形词（月份、国家等）识别
 * - 释义清洗、音标格式化、SQLite 词条 → 全局义项
 * - 单元对比与按参考书重建单元
 *
 * 真读写文件/数据库在 sqlite-audit.ts；这里保持可单测。
 */
import type {
  GlobalSense,
  LexiconMeaning,
  LexiconSentence
} from '../../src/data/vocabulary/senses'
import { normalizeSenseEntry } from '../../src/data/vocabulary/senses'

/** 当前仓库 PEP / 人教精通 / 冀教 词书 → SQLite books.id。 */
export const SQLITE_BOOK_REFS: Record<string, string> = {
  'pep-g1a-2024': 'superword_book121',
  'pep-g1b-2025': 'superword_book307',
  'pep-g2a-2025': 'superword_book122',
  'pep-g2b-2026': 'superword_book306',
  'pep-g3a-2024': 'superword_book875',
  'pep-g3b-2025': 'superword_book752',
  'pep-g4a-2025': 'superword_book884',
  'pep-g4b-2026': 'superword_book670',
  'pep-g5a-2026': 'superword_book869',
  'pep-g5b-2027': 'superword_book756',
  'pep-g6a-2027': 'superword_book792',
  'pep-j7a-2024': 'superword_book872',
  'pep-j7b-2025': 'superword_book773',
  'pep-j8a-2025': 'superword_book536',
  'pep-j8b-2026': 'superword_book664',
  'pep-j9a-2026': 'superword_book790',
  'pep-j9b-2027': 'superword_book791',
  'pep-s-b1': '6308947ba06fbe198db6248a',
  'pep-s-b2': '6308949be2a42b1d6f5b1355',
  'pep-s-b3': '63089526c3fc438adc9015b1',
  'pep-s-x1': '62c4f6bd8050a66048eb579e',
  'pep-s-x2': '62c562b28c319f65122eae37',
  'pep-s-x3': '62c63fb63cb9eed92a937b6d',
  'pep-s-x4': '62c6430ffd84980ca2f45df8',
  'jt-g1a-2024': 'superword_book125',
  'jt-g1b-2025': 'superword_book338',
  'jt-g2a-2025': 'superword_book126',
  'jt-g2b-2026': 'superword_book337',
  'jt-g3a-2024': 'superword_book27',
  'jt-g3b-2025': 'superword_book322',
  'jt-g4a-2025': 'superword_book873',
  'jt-g4b-2026': 'superword_book721',
  'jt-g5a-2026': 'superword_book817',
  'jt-g6a-2027': 'superword_book818',
  // 冀教版：小学（一年级起点“一起”）
  'jj-y1a': '616a8bf8f8f3e34ab0d1e5c7',
  'jj-y1b': '61725fb7bf8781dc4ce2837a',
  'jj-y2a': '61729285f5d6a4eddbf7f7b2',
  'jj-y2b': '61b466c9b68d951a921335eb',
  'jj-y3a': '61b4679fef8d3279bfb56365',
  'jj-y3b': '61b46990b982216c4296f830',
  'jj-y4a': '61b468b6562374fd172e3b05',
  'jj-y4b': '61b46a2eb84bc22ca5826dff',
  'jj-y5a': '61b46ad8cabb12176699ecee',
  'jj-y5b': '61b46ae5cabb1272e199ed03',
  'jj-y6a': '61b46af0b9363f8601bf35a4',
  'jj-y6b': '61b46afbb3d89c7a615532c6',
  // 冀教版：小学（三年级起点“三起”）
  'jj-s3a': 'superword_book30',
  'jj-s3b': 'superword_book304',
  'jj-s4a': 'superword_book871',
  'jj-s4b': 'superword_book702',
  'jj-s5a': 'superword_book805',
  'jj-s5b': '61b45fb83ad7c074f3d6ff5b',
  'jj-s6a': 'superword_book806',
  'jj-s6b': '61b4649d427e583315fffca3',
  // 冀教版：初中
  'jj-j7a': 'superword_book7',
  'jj-j7b': 'superword_book311',
  'jj-j8a': 'superword_book549',
  'jj-j8b': 'superword_book722',
  'jj-j9a': 'superword_book795',
  // 冀教版：高中
  'jj-s-b1': '1655',
  'jj-s-b2': '1656',
  'jj-s-b3': '1657',
  'jj-s-x1': '1658',
  'jj-s-x2': '1659',
  'jj-s-x3': '1660',
  'jj-s-x4': '1661',
  // 外研新思维英语 少儿版
  'xsw-0': 'superword_book480',
  'xsw-1': 'superword_book481',
  'xsw-2': 'superword_book482',
  'xsw-3': 'superword_book483',
  'xsw-4': 'superword_book484',
  'xsw-5': 'superword_book485',
  'xsw-6': 'superword_book486',
  // Reading Explorer
  're-f': 'superword_book203',
  're-1': 'superword_book198',
  're-2': 'superword_book199',
  're-3': 'superword_book200',
  're-4': 'superword_book201',
  're-5': 'superword_book202',
  // Oxford Discover
  'od-f': 'superword_book860',
  'od-1': 'superword_book135',
  'od-2': 'superword_book136',
  'od-3': 'superword_book137',
  'od-4': 'superword_book138',
  'od-5': 'superword_book139',
  'od-6': 'superword_book140',
  // Power Up（采用词表更全的“参考二”1–3 级）
  'pu-0': 'superword_book49',
  'pu-1': 'superword_book50',
  'pu-2': 'superword_book51',
  'pu-3': 'superword_book52',
  'pu-4': 'superword_book205'
}

/** 某书在 SQLite 中哪些分类算人教 PEP / 精通 / 冀教及分级阅读系列（PEP/精通含旧教材回收站）。 */
export const REFERENCE_CATEGORIES = [
  '人教PEP版',
  '人教精通版',
  '人教版',
  '人教最新版',
  '小学-人教PEP版',
  '小学-人教精通版',
  '初中-人教版',
  '高中-人教版',
  '冀教版一起',
  '冀教版三起',
  '冀教版',
  '外研新思维英语 少儿版',
  'Reading Explorer',
  'Oxford Discover',
  'Power Up（参考版）'
]

/** 主单元标题：Unit N（可带主题后缀）/ Starter Unit N / Welcome Unit；排除字母表、Primary School 复习、数词等附录。 */
export const MAIN_UNIT_TITLE_RE = /^(?:Starter\s*Unit\s*\d+|Welcome\s*Unit|Unit\s*\d+(?:\s+.+)?)$/i

/** 参考库里混有描述性短语（如 the first month of the year），不是词表词头，不能进单元/词典。 */
export const NON_HEADWORD_PHRASE_RE = /^the\s+.+\s+month\s+of\s+the\s+year$/i

export interface SqliteWordRow {
  wid?: number
  word: string
  us?: string | null
  uk?: string | null
  tran_memo?: string | null
  new_tran?: string | null
  whole_tran?: string | null
  y_sentences?: string | null
}

export interface RefWordItem {
  raw: string
  def: string
  /** SQLite words.wid；用于词形带省略号等文本查不到的短语兜底。 */
  wid?: number
}

export interface RefUnit {
  title: string
  words: RefWordItem[]
}

export interface OurUnit {
  id: string
  title: string
  theme?: string
  words: string[]
  [key: string]: unknown
}

export interface HeteronymInfo {
  word: string
  senseKey: string
  senseLabel?: string
  meaning?: string
  wordClass?: string
}

/** key = word#senseKey */
export type HeteronymRegistry = Record<string, HeteronymInfo>

export interface UnitDiff {
  index: number
  ourTitle: string
  refTitle: string
  oursCount: number
  refCount: number
  /** 参考单元里有、我们整本书都没有的词（需要新增）。 */
  missing: string[]
  /** 我们放在别的单元、参考应在本单元的词。 */
  movedIn: string[]
  /** 我们本单元有、参考属于其它单元的词。 */
  movedOut: string[]
  /** 我们本单元有、参考主单元里根本没有的词（PDF 解析残留/附录词）。 */
  extra: string[]
  orderDiff: boolean
  match: boolean
}

export interface BookUnitDiff {
  units: UnitDiff[]
  /** 我们多出来的单元（参考书没有）。 */
  extraUnits: Array<{ id: string; title: string; words: string[] }>
  /** 参考书没有、我们书里存在的词（去重，含 extra 单元）。 */
  extras: string[]
  missing: string[]
  moved: string[]
  orderMismatchUnits: number
  match: boolean
}

export interface RebuildResult {
  units: OurUnit[]
  added: string[]
  dropped: string[]
  refWordCount: number
}

export function parseUnitRef(raw: string): { word: string; senseKey: string } {
  const text = String(raw ?? '').trim()
  const index = text.lastIndexOf('#')
  if (index <= 0) return { word: text.toLowerCase(), senseKey: '' }
  return {
    word: text.slice(0, index).trim().toLowerCase(),
    senseKey: text.slice(index + 1).trim()
  }
}

/** 保留连字符/缩写点等拼写细节的规范词形；用于写入和查词。 */
export function canonicalReferenceWord(raw: string): string {
  let w = String(raw ?? '').trim().toLowerCase()
  w = w.replace(/[’‘]/g, "'").replace(/[“”]/g, '"')
  w = w.replace(/\(s\)/gi, '')
  w = w.replace(/\.{3}|…/g, ' ')
  w = w.replace(/\s+/g, ' ').trim()
  // 去掉句末标点；a.m. / p.m. 这类单段缩写保留末尾点
  if (/\s/.test(w) || !/\.[a-z]\.$/.test(w)) {
    w = w.replace(/[.,;:!?。，；：！？]+$/g, '').trim()
  }
  return w
}

/** 用于对比的键：忽略连字符/空格差异、senseKey 与常见排版噪声。 */
export function wordKey(raw: string): string {
  const parsed = parseUnitRef(raw)
  const base = /#/.test(String(raw ?? '')) ? parsed.word : String(raw ?? '')
  return canonicalReferenceWord(base)
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 参考书里可能有 `by bike/bus`、`turn right/left` 这类斜杠缩写；
 * 拆成多个词，和单册词表（by bike、by bus）对齐。
 */
export function splitReferenceWord(raw: string): string[] {
  const text = String(raw ?? '').trim()
  if (!text.includes('/')) return [canonicalReferenceWord(text)]
  const tokens = text.split(/\s+/)
  const index = tokens.findIndex(token => token.includes('/'))
  if (index < 0) return [canonicalReferenceWord(text)]
  const parts = tokens[index].split('/').filter(Boolean)
  if (parts.length < 2) return [canonicalReferenceWord(text)]
  if (!parts.every(part => /^[A-Za-z][A-Za-z'’-]*$/.test(part))) {
    return [canonicalReferenceWord(text)]
  }
  const prefix = tokens.slice(0, index)
  const suffix = tokens.slice(index + 1)
  return parts.map(part => canonicalReferenceWord([...prefix, part, ...suffix].join(' ')))
}

const POS_ALT = [
  'interj',
  'phrase',
  'modal',
  'auxv',
  'abbr',
  'adj',
  'adv',
  'prep',
  'pron',
  'conj',
  'num',
  'int',
  'art',
  'aux',
  'det',
  'phr',
  'pl',
  'sing',
  'n',
  'v',
  'vt',
  'vi'
].join('|')
const POS_UNIT = `(?:${POS_ALT})(?:\\.|\\s+|$)`
const POS_PREFIX_RE = new RegExp(
  `^${POS_UNIT}(?:\\s*[&/]\\s*${POS_UNIT})*\\s*`,
  'i'
)

/** `n. 名字` / `n.&adj. 橙红色` / `phrase. 快点` → 去掉词性前缀。 */
export function cleanDefinition(raw: string): string {
  let text = String(raw ?? '').trim()
  if (!text) return ''
  text = text.replace(/^[=＝]\s*/, '')
  const match = text.match(POS_PREFIX_RE)
  if (match && match[0]) {
    const rest = text.slice(match[0].length).trim()
    if (rest) text = rest
  }
  return text
    .replace(/\s*;\s*/g, '；')
    .replace(/\s*，\s*/g, '，')
    .replace(/\s+/g, ' ')
    .replace(/^[：:]\s*/, '')
    .replace(/^\/+/, '')
    .trim()
}

export interface TranslationEntry {
  pos: string
  zh: string
}

/** 解析 SQLite 的 new_tran/tran_memo JSON 数组（如 `["n. 颜色","v. 着色"]`）。 */
export function parseTranslationEntries(
  rawJson: string | null | undefined,
  fallbackText?: string
): TranslationEntry[] {
  let list: string[] = []
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson)
      if (Array.isArray(parsed)) {
        list = parsed.filter(item => typeof item === 'string').map(item => item.trim()).filter(Boolean)
      } else if (typeof parsed === 'string') {
        list = [parsed]
      }
    } catch {
      list = []
    }
  }
  const out: TranslationEntry[] = []
  const seen = new Set<string>()
  const push = (text: string) => {
    const raw = text.trim()
    if (!raw) return
    const match = raw.match(POS_PREFIX_RE)
    let pos = ''
    let zh = raw
    if (match && match[0]) {
      pos = match[0]
        .trim()
        .replace(/\s*([&/])\s*/g, '$1')
        .replace(/\.$/, '')
        .trim()
      const rest = raw.slice(match[0].length).trim()
      if (rest) zh = rest
    }
    zh = zh
      .replace(/\s*;\s*/g, '；')
      .replace(/\s+/g, ' ')
      .replace(/^[：:]\s*/, '')
      .trim()
    if (!zh) return
    const key = `${pos}\0${zh}`
    if (seen.has(key)) return
    seen.add(key)
    out.push({ pos, zh })
  }
  for (const item of list) push(item)
  if (!out.length && fallbackText) push(fallbackText)
  return out
}

export function formatSqlitePhonetic(raw: unknown): string {
  let text = String(raw ?? '').trim()
  if (!text) return ''
  if (/^\[.*\]$/.test(text)) return ''
  text = text.replace(/^\/+|\/+$/g, '').trim()
  if (!text) return ''
  return `/${text}/`
}

function stripHtml(text: string): string {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
}

export interface SqliteExample {
  en: string
  zh?: string
}

export function parseSqliteExamples(rawJson: unknown, limit = 2): SqliteExample[] {
  if (!rawJson || typeof rawJson !== 'string') return []
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const out: SqliteExample[] = []
  const seen = new Set<string>()
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue
    const obj = item as Record<string, unknown>
    const en = stripHtml(String(obj.sentence ?? ''))
      .replace(/\s+/g, ' ')
      .trim()
    const zh = stripHtml(String(obj.meaning ?? ''))
      .replace(/\s+/g, ' ')
      .trim()
    if (!en) continue
    const key = en.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ en, ...(zh ? { zh } : {}) })
    if (out.length >= limit) break
  }
  return out
}

/** 用参考库 words 行（+ 书内释义兜底）生成新的全局义项。 */
export function buildSenseFromSqlite(
  row: Partial<SqliteWordRow> | undefined,
  fallbackDefinition = ''
): GlobalSense | null {
  let entries = parseTranslationEntries(row?.new_tran ?? null)
  if (!entries.length) entries = parseTranslationEntries(row?.tran_memo ?? null)
  if (!entries.length) entries = parseTranslationEntries(null, fallbackDefinition)
  if (!entries.length) return null

  const meanings: LexiconMeaning[] = entries.map(entry => ({
    ...(entry.pos ? { pos: entry.pos } : {}),
    meaning: { zh: entry.zh },
    sentences: []
  }))
  const examples = parseSqliteExamples(row?.y_sentences, 2)
  if (examples.length) {
    const sentences: LexiconSentence[] = examples.map((example, index) => ({
      en: example.en,
      ...(example.zh ? { zh: example.zh } : {}),
      role: index === 0 ? 'basic' : 'ext'
    }))
    meanings[0].sentences = sentences
  }

  const uk = formatSqlitePhonetic(row?.uk)
  const us = formatSqlitePhonetic(row?.us)
  const raw: Record<string, unknown> = {
    meanings,
    status: 'pending',
    origin: 'zhiyuwords-sqlite'
  }
  if (uk || us) raw.phonetic = { ...(uk ? { uk } : {}), ...(us ? { us } : {}) }
  return normalizeSenseEntry(raw)
}

export function isSuspiciousMeaning(text: string | null | undefined): boolean {
  const value = String(text ?? '').trim()
  if (!value) return true
  if (value.includes('[待校对]')) return true
  if (/^[)）]/.test(value)) return true
  if (/^的(比较级|最高级|过去式|过去分词|现在分词|第三人称|复数)/.test(value)) return true
  return false
}

function meaningTokens(text: string): string[] {
  return cleanDefinition(text)
    .split(/[；;，,、/]+/)
    .map(part => part.replace(/[。.]+$/g, '').trim())
    .filter(Boolean)
}

/** 释义是否语义等价（忽略词性、分隔符、顺序和包含关系）。 */
export function meaningsEquivalent(a: string, b: string): boolean {
  if (isSuspiciousMeaning(a) || isSuspiciousMeaning(b)) return false
  const left = meaningTokens(a)
  const right = meaningTokens(b)
  if (!left.length || !right.length) return false
  const leftSet = [...new Set(left)].sort()
  const rightSet = [...new Set(right)].sort()
  if (leftSet.length === rightSet.length && leftSet.every((item, index) => item === rightSet[index])) {
    return true
  }
  const oneContainsOther = (from: string[], to: string[]) =>
    from.every(item => to.some(other => other.includes(item) || item.includes(other)))
  return oneContainsOther(leftSet, rightSet) || oneContainsOther(rightSet, leftSet)
}

/** 根据释义/大小写，判断参考词是否应落到 heteronyms.json 的某个强义项。 */
export function pickHeteronymSenseKey(
  word: string,
  raw: string,
  def: string,
  heteronyms: HeteronymRegistry
): string {
  const target = canonicalReferenceWord(word)
  const candidates = Object.values(heteronyms).filter(
    entry => entry.word.trim().toLowerCase() === target
  )
  if (!candidates.length) return ''
  const cleanDef = cleanDefinition(def)
  const matched = candidates.filter(entry => {
    if (!entry.meaning) return false
    return entry.meaning
      .split(/[；;，,]/)
      .map(part => part.trim())
      .some(part => part && cleanDef.includes(part))
  })
  if (matched.length === 1) return matched[0].senseKey
  if (matched.length > 1) {
    matched.sort((a, b) => (b.meaning?.length || 0) - (a.meaning?.length || 0))
    return matched[0].senseKey
  }
  if (/^[A-Z]/.test(String(raw ?? '').trim())) {
    const proper = candidates.find(entry =>
      /^(month|weekday|country|place|language|festival|brand)$/.test(entry.wordClass || '')
    )
    if (proper) return proper.senseKey
  }
  return ''
}

export function extractReferenceUnits(rawUnits: unknown): RefUnit[] {
  if (!Array.isArray(rawUnits)) return []
  const out: RefUnit[] = []
  const letterUnits: RefUnit[] = []
  const introUnits: RefUnit[] = []
  let seenMain = false
  for (const item of rawUnits) {
    if (!item || typeof item !== 'object') continue
    const unit = item as Record<string, unknown>
    const title = String(unit.title ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/^Starter\s*Unit\s*(\d+)$/i, 'Starter Unit $1')
      .replace(/^Unit\s*(\d+)(?=\s|$)/i, 'Unit $1')
    const isMain = MAIN_UNIT_TITLE_RE.test(title)
    // 部分低年级词书按字母 A–Z 分单元（如冀教版一起一年级下），没有 Unit N 时回退到字母单元。
    const isLetter = /^[A-Z]$/.test(title)
    if (!isMain && !isLetter) {
      // 主单元之前的导入/热身单元（如 Unit hello / Unit starter / Say Hello）也纳入词表。
      if (!seenMain && title) {
        const list = Array.isArray(unit.list) ? unit.list : []
        if (list.length > 0) introUnits.push({ title, words: parseReferenceWords(list) })
      }
      continue
    }
    const list = Array.isArray(unit.list) ? unit.list : []
    const refUnit = { title, words: parseReferenceWords(list) }
    if (isMain) {
      out.push(refUnit)
      seenMain = true
    } else {
      letterUnits.push(refUnit)
    }
  }
  if (out.length) return [...introUnits, ...out]
  return letterUnits
}

function parseReferenceWords(list: unknown[]): RefWordItem[] {
  const words: RefWordItem[] = []
  for (const word of list) {
    if (!word || typeof word !== 'object') continue
    const entry = word as Record<string, unknown>
    const raw = String(entry.w ?? '').trim()
    if (!raw) continue
    if (NON_HEADWORD_PHRASE_RE.test(raw)) continue
    const wid = typeof entry.id === 'number' ? entry.id : undefined
    words.push({
      raw,
      def: String(entry.def ?? '').trim(),
      ...(wid !== undefined ? { wid } : {})
    })
  }
  return words
}

function referenceUnitKeys(unit: RefUnit): Array<{ key: string; canonical: string }> {
  const out: Array<{ key: string; canonical: string }> = []
  for (const word of unit.words) {
    for (const canonical of splitReferenceWord(word.raw)) {
      out.push({ key: wordKey(canonical), canonical })
    }
  }
  return out
}

export function compareOurUnitsWithReference(
  ourUnits: OurUnit[],
  refUnits: RefUnit[]
): BookUnitDiff {
  const ourAnyUnitKey = new Set<string>()
  const refUnitIndexesByKey = new Map<string, Set<number>>()
  refUnits.forEach((unit, index) => {
    for (const item of referenceUnitKeys(unit)) {
      const existing = refUnitIndexesByKey.get(item.key)
      if (existing) existing.add(index)
      else refUnitIndexesByKey.set(item.key, new Set([index]))
    }
  })
  for (const unit of ourUnits) {
    for (const word of unit.words) ourAnyUnitKey.add(wordKey(word))
  }

  const units: UnitDiff[] = refUnits.map((refUnit, index) => {
    const ourUnit = ourUnits[index]
    const ours = ourUnit?.words || []
    const refItems = referenceUnitKeys(refUnit)
    const refKeys = refItems.map(item => item.key)
    const ourKeys = ours.map(word => wordKey(word))
    const ourKeySet = new Set(ourKeys)
    const refGlobalKeySet = new Set(refKeys)

    const missing: string[] = []
    const movedIn: string[] = []
    const seenMissing = new Set<string>()
    for (const item of refItems) {
      if (ourKeySet.has(item.key) || seenMissing.has(item.key)) continue
      seenMissing.add(item.key)
      if (ourAnyUnitKey.has(item.key)) movedIn.push(item.canonical)
      else missing.push(item.canonical)
    }

    const movedOut: string[] = []
    const extra: string[] = []
    const seenOut = new Set<string>()
    for (let i = 0; i < ours.length; i += 1) {
      const key = ourKeys[i]
      const targets = refUnitIndexesByKey.get(key)
      if (!targets) {
        if (!seenOut.has(`extra:${key}`)) {
          seenOut.add(`extra:${key}`)
          extra.push(ours[i])
        }
      } else if (!targets.has(index)) {
        if (!seenOut.has(`moved:${key}`)) {
          seenOut.add(`moved:${key}`)
          movedOut.push(ours[i])
        }
      }
    }

    const sharedRef = refKeys.filter(key => ourKeySet.has(key))
    const sharedOurs = ourKeys.filter(key => refGlobalKeySet.has(key))
    const orderDiff =
      sharedRef.length === sharedOurs.length &&
      sharedRef.some((key, i) => key !== sharedOurs[i])

    return {
      index,
      ourTitle: ourUnit?.title || '',
      refTitle: refUnit.title,
      oursCount: ours.length,
      refCount: refItems.length,
      missing,
      movedIn,
      movedOut,
      extra,
      orderDiff,
      match:
        !missing.length &&
        !movedIn.length &&
        !movedOut.length &&
        !extra.length &&
        !orderDiff &&
        ours.length === refItems.length
    }
  })

  const extraUnits = ourUnits.slice(refUnits.length).map(unit => ({
    id: unit.id,
    title: unit.title,
    words: [...(unit.words || [])]
  }))

  const extraSet = new Set<string>()
  const extras: string[] = []
  for (const unit of units) {
    for (const word of unit.extra) {
      const key = wordKey(word)
      if (extraSet.has(key)) continue
      extraSet.add(key)
      extras.push(word)
    }
  }
  for (const unit of extraUnits) {
    for (const word of unit.words) {
      const key = wordKey(word)
      if (extraSet.has(key)) continue
      extraSet.add(key)
      extras.push(word)
    }
  }

  const missingSet = new Set<string>()
  const missing: string[] = []
  const movedSet = new Set<string>()
  const moved: string[] = []
  for (const unit of units) {
    for (const word of unit.missing) {
      if (missingSet.has(word)) continue
      missingSet.add(word)
      missing.push(word)
    }
    for (const word of unit.movedIn) {
      if (movedSet.has(word)) continue
      movedSet.add(word)
      moved.push(word)
    }
  }

  return {
    units,
    extraUnits,
    extras,
    missing,
    moved,
    orderMismatchUnits: units.filter(unit => unit.orderDiff).length,
    match: units.every(unit => unit.match) && extraUnits.every(unit => unit.words.length === 0)
  }
}

/**
 * 以参考书主单元为准重建单元词表：
 * - 加回缺失词、纠正错位词/词序；
 * - 保留我们已有的拼写和 `word#senseKey`；
 * - 参考书没有的词默认删除（写入报告）；`keepExtras` 时留在原单元末尾。
 */
export function rebuildUnitsFromReference(
  ourUnits: OurUnit[],
  refUnits: RefUnit[],
  heteronyms: HeteronymRegistry,
  opts: { keepExtras?: boolean } = {}
): RebuildResult {
  const ourRefByKey = new Map<string, string>()
  for (const unit of ourUnits) {
    for (const ref of unit.words || []) {
      const key = wordKey(ref)
      const existing = ourRefByKey.get(key)
      if (!existing) {
        ourRefByKey.set(key, ref)
      } else if (!existing.includes('#') && ref.includes('#')) {
        ourRefByKey.set(key, ref)
      }
    }
  }

  const refGlobalKeys = new Set<string>()
  for (const unit of refUnits) {
    for (const item of referenceUnitKeys(unit)) refGlobalKeys.add(item.key)
  }

  const added: string[] = []
  const addedSet = new Set<string>()
  const dropped: string[] = []
  const droppedSet = new Set<string>()
  const keptExtraKeys = new Set<string>()

  const units: OurUnit[] = refUnits.map((refUnit, index) => {
    const prev = ourUnits[index]
    const words: string[] = []
    for (const word of refUnit.words) {
      for (const canonical of splitReferenceWord(word.raw)) {
        const key = wordKey(canonical)
        let ref = ourRefByKey.get(key)
        if (!ref) {
          const senseKey = pickHeteronymSenseKey(canonical, word.raw, word.def, heteronyms)
          ref = senseKey ? `${canonical}#${senseKey}` : canonical
          if (!addedSet.has(ref)) {
            addedSet.add(ref)
            added.push(ref)
          }
        }
        words.push(ref)
      }
    }
    if (opts.keepExtras && prev) {
      for (const ref of prev.words || []) {
        const key = wordKey(ref)
        if (refGlobalKeys.has(key)) continue
        if (words.some(item => wordKey(item) === key)) continue
        if (keptExtraKeys.has(key)) continue
        keptExtraKeys.add(key)
        words.push(ref)
      }
    }
    const base: OurUnit = prev ? { ...prev } : { id: `u${index + 1}`, title: refUnit.title, words: [] }
    return {
      ...base,
      id: prev?.id || `u${index + 1}`,
      title: prev?.title || refUnit.title,
      words
    }
  })

  for (const unit of ourUnits) {
    for (const ref of unit.words || []) {
      const key = wordKey(ref)
      if (refGlobalKeys.has(key) || keptExtraKeys.has(key)) continue
      if (droppedSet.has(ref)) continue
      droppedSet.add(ref)
      dropped.push(ref)
    }
  }

  return {
    units,
    added,
    dropped,
    refWordCount: refUnits.reduce(
      (total, unit) => total + unit.words.reduce((n, word) => n + splitReferenceWord(word.raw).length, 0),
      0
    )
  }
}
