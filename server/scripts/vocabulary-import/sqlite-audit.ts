#!/usr/bin/env ts-node
/**
 * 用 zhiyuwords.sqlite 校对 / 补全词书与全局词典。
 *
 * 用法（在 server/ 下）：
 *   npm run sqlite:check                         # 只审计，写报告
 *   npm run sqlite:check -- pep-g5a-2026         # 只审计指定词书
 *   npm run sqlite:check -- --list-books         # 看 SQLite 里有哪些人教 PEP / 精通 / 冀教词书
 *   npm run sqlite:fix -- pep-g5a-2026 jt-g6a-2027    # 按参考书修正单元、gloss 种子、全局音标/缺失义项
 *   npm run sqlite:fix -- --all-senses           # 另外补全整个全局词典的英美音标
 *   npm run sqlite:check -- --import <sqliteId>:<code>   # 从 SQLite 导入一本新词书
 *
 * 选项：
 *   --sqlite <path>      指定 sqlite 文件（默认 server/data/build/english/zhiyuwords.sqlite）
 *   --out <dir>`         报告目录（默认 server/data/artifacts/english/sqlite-reports）
 *   --keep-extras        --fix 时保留参考书没有的旧词（默认删除并写进报告）
 *   --force-gloss        强制用参考释义覆盖 gloss 种子
 *   --force-phonetic     强制用参考音标覆盖已有英美音标
 *   --all-senses         把音标补全范围扩大到整个全局词典
 *   --name / --level / --description  配合 --import 指定新书中文名 / 级别 / 描述
 *   --list-books         列出 SQLite 中的人教 PEP / 精通 / 冀教词书及映射状态
 *
 * 执行 --fix 后请同步数据库：
 *   npm run tongbu:cishu -- --force <codes>
 *   npm run test:vocabulary
 */
import fs from 'fs'
import path from 'path'
import { ENGLISH_ARTIFACTS, ENGLISH_BUILD, ENGLISH_DOWNLOADS } from '../../src/data/paths'
import { loadHeteronyms, lookupHeteronymSense } from '../../src/data/vocabulary/heteronyms'
import {
  clearSensesCache,
  loadSourceSenses,
  normalizeSenseEntry,
  saveGlobalSenseShards,
  type GlobalSense
} from '../../src/data/vocabulary/senses'
import {
  bookJsonPath,
  curriculumToSlimWords,
  loadCurriculumBook,
  unitsPath,
  type CurriculumBook
} from './curriculum'
import {
  NON_HEADWORD_PHRASE_RE,
  REFERENCE_CATEGORIES,
  SQLITE_BOOK_REFS,
  buildSenseFromSqlite,
  cleanDefinition,
  compareOurUnitsWithReference,
  extractReferenceUnits,
  formatSqlitePhonetic,
  isSuspiciousMeaning,
  meaningsEquivalent,
  parseTranslationEntries,
  pickHeteronymSenseKey,
  rebuildUnitsFromReference,
  splitReferenceWord,
  wordKey,
  type BookUnitDiff,
  type HeteronymRegistry,
  type OurUnit,
  type RefUnit,
  type RefWordItem,
  type SqliteWordRow
} from './sqlite-reference'

const PEP_GLOSS_DIR = path.join(ENGLISH_BUILD, 'sources', 'pep')
const REPORT_DIR = path.join(ENGLISH_ARTIFACTS, 'sqlite-reports')
const DEFAULT_SQLITE_CANDIDATES = [
  path.join(ENGLISH_BUILD, 'zhiyuwords.sqlite'),
  path.join(ENGLISH_DOWNLOADS, 'dictionary', 'zhiyuwords.sqlite')
]

interface CliOptions {
  sqlite?: string
  out?: string
  books: string[]
  fix: boolean
  keepExtras: boolean
  forceGloss: boolean
  forcePhonetic: boolean
  allSenses: boolean
  listBooks: boolean
  importSpec?: string
  importName?: string
  importLevel?: string
  importDescription?: string
  help: boolean
}

interface SqliteBook {
  id: string
  name: string
  levelName: string
  grade: string
  categoryName: string
  vocCount: number
  unitsRaw: unknown[]
  units: RefUnit[]
  allUnitTitles: string[]
}

interface CandidateBook {
  id: string
  name: string
  categoryName: string
  levelName: string
  grade: string
  vocCount: number
  mainUnitCount: number
  mainWordCount: number
  uniqueWordCount: number
  mappedCode: string
  legacy: boolean
}

interface SqliteRow {
  [key: string]: unknown
}

interface SqliteStatement {
  all(...params: unknown[]): SqliteRow[]
  get(...params: unknown[]): SqliteRow | undefined
}

interface SqliteDatabase {
  prepare(sql: string): SqliteStatement
  close(): void
}

class ReferenceDb {
  private db: SqliteDatabase
  private wordsByLower = new Map<string, SqliteWordRow[]>()
  private wordsByWid = new Map<number, SqliteWordRow>()
  private sentences = new Map<number, string | null>()
  private books = new Map<string, SqliteBook | null>()

  constructor(file: string) {
    const { DatabaseSync } = require('node:sqlite') as {
      DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => SqliteDatabase
    }
    this.db = new DatabaseSync(file, { readOnly: true })
    const rows = this.db
      .prepare('SELECT wid, word, us, uk, tran_memo, new_tran FROM words')
      .all() as unknown as Array<Record<string, unknown>>
    for (const row of rows) {
      const word = String(row.word ?? '').trim()
      if (!word) continue
      const entry: SqliteWordRow = {
        wid: typeof row.wid === 'number' ? row.wid : undefined,
        word,
        us: row.us == null ? null : String(row.us),
        uk: row.uk == null ? null : String(row.uk),
        tran_memo: row.tran_memo == null ? null : String(row.tran_memo),
        new_tran: row.new_tran == null ? null : String(row.new_tran)
      }
      const lower = word.toLowerCase()
      const list = this.wordsByLower.get(lower)
      if (list) list.push(entry)
      else this.wordsByLower.set(lower, [entry])
      if (typeof entry.wid === 'number') this.wordsByWid.set(entry.wid, entry)
    }
  }

  close(): void {
    this.db.close()
  }

  lookupWord(word: string): SqliteWordRow | undefined {
    const text = String(word ?? '').trim()
    if (!text) return undefined
    const find = (value: string): SqliteWordRow | undefined => {
      const rows = this.wordsByLower.get(value.toLowerCase())
      if (!rows || !rows.length) return undefined
      return (
        rows.find(row => row.word === value) ||
        rows.find(row => row.word === value.toLowerCase()) ||
        rows[0]
      )
    }
    const direct = find(text)
    if (direct) return direct
    // 参考库把缩写存成无尾点的形式（如 U.K / U.S），词书里可能带尾点。
    const trimmed = text.replace(/\.+$/, '')
    return trimmed && trimmed !== text ? find(trimmed) : undefined
  }

  lookupWordByWid(wid: number | undefined): SqliteWordRow | undefined {
    if (typeof wid !== 'number') return undefined
    return this.wordsByWid.get(wid)
  }

  ySentences(row: SqliteWordRow | undefined): string | null {
    if (!row || typeof row.wid !== 'number') return null
    if (this.sentences.has(row.wid)) return this.sentences.get(row.wid) ?? null
    const found = this.db
      .prepare('SELECT y_sentences FROM words WHERE wid = ?')
      .get(row.wid) as unknown as { y_sentences?: unknown } | undefined
    const value = found && found.y_sentences != null ? String(found.y_sentences) : null
    this.sentences.set(row.wid, value)
    return value
  }

  getBook(id: string): SqliteBook | undefined {
    if (this.books.has(id)) return this.books.get(id) || undefined
    const row = this.db
      .prepare(
        'SELECT id, name, level_name, category_name, voc_count, units, grade FROM books WHERE id = ?'
      )
      .get(id) as unknown as Record<string, unknown> | undefined
    if (!row) {
      this.books.set(id, null)
      return undefined
    }
    let unitsRaw: unknown[] = []
    let allUnitTitles: string[] = []
    try {
      const parsed = JSON.parse(String(row.units ?? '[]'))
      if (Array.isArray(parsed)) {
        unitsRaw = parsed
        allUnitTitles = parsed
          .map(item => String((item as Record<string, unknown> | null)?.title ?? '').trim())
          .filter(Boolean)
      }
    } catch {
      unitsRaw = []
    }
    const book: SqliteBook = {
      id: String(row.id ?? id),
      name: String(row.name ?? id),
      levelName: String(row.level_name ?? ''),
      grade: String(row.grade ?? ''),
      categoryName: String(row.category_name ?? ''),
      vocCount: Number(row.voc_count ?? 0),
      unitsRaw,
      units: extractReferenceUnits(unitsRaw),
      allUnitTitles
    }
    this.books.set(id, book)
    return book
  }

  listCandidates(): CandidateBook[] {
    const placeholders = REFERENCE_CATEGORIES.map(() => '?').join(', ')
    const rows = this.db
      .prepare(
        `SELECT id, name, level_name, grade, category_name, voc_count, units FROM books
         WHERE category_name IN (${placeholders})
         ORDER BY category_name, book_order, name`
      )
      .all(...REFERENCE_CATEGORIES) as unknown as Array<Record<string, unknown>>
    const codeById = new Map(Object.entries(SQLITE_BOOK_REFS).map(([code, id]) => [id, code]))
    const out: CandidateBook[] = []
    for (const row of rows) {
      const id = String(row.id ?? '')
      let unitsRaw: unknown[] = []
      try {
        const parsed = JSON.parse(String(row.units ?? '[]'))
        if (Array.isArray(parsed)) unitsRaw = parsed
      } catch {
        unitsRaw = []
      }
      const refUnits = extractReferenceUnits(unitsRaw)
      const keys = new Set<string>()
      let mainWordCount = 0
      for (const unit of refUnits) {
        for (const word of unit.words) {
          for (const variant of splitReferenceWord(word.raw)) {
            mainWordCount += 1
            keys.add(wordKey(variant))
          }
        }
      }
      const categoryName = String(row.category_name ?? '')
      out.push({
        id,
        name: String(row.name ?? id),
        categoryName,
        levelName: String(row.level_name ?? ''),
        grade: String(row.grade ?? ''),
        vocCount: Number(row.voc_count ?? 0),
        mainUnitCount: refUnits.length,
        mainWordCount,
        uniqueWordCount: keys.size,
        mappedCode: codeById.get(id) || '',
        legacy: categoryName.startsWith('小学-') || categoryName.startsWith('初中-') || categoryName.startsWith('高中-')
      })
    }
    return out
  }
}

interface FlatGloss {
  phonetic?: string
  meaning?: string
  [key: string]: unknown
}

interface GlossFileData {
  kind: 'flat' | 'wrapped'
  filePath: string
  bookCode?: string
  flat?: Record<string, FlatGloss>
  wrapped?: Record<string, string>
}

function glossFilePath(code: string): string {
  return path.join(PEP_GLOSS_DIR, `${code}-glosses.json`)
}

function loadGlossFile(code: string): GlossFileData {
  const filePath = glossFilePath(code)
  if (!fs.existsSync(filePath)) {
    return { kind: 'flat', filePath, flat: {} }
  }
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Record<string, unknown>
  if (
    raw &&
    typeof raw === 'object' &&
    !Array.isArray(raw) &&
    raw.glosses &&
    typeof raw.glosses === 'object' &&
    !Array.isArray(raw.glosses)
  ) {
    const wrapped: Record<string, string> = {}
    for (const [key, value] of Object.entries(raw.glosses as Record<string, unknown>)) {
      wrapped[key.trim().toLowerCase()] = String(value ?? '')
    }
    return {
      kind: 'wrapped',
      filePath,
      bookCode: String(raw.bookCode ?? code),
      wrapped
    }
  }
  const flat: Record<string, FlatGloss> = {}
  for (const [key, value] of Object.entries(raw || {})) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      flat[key.trim().toLowerCase()] = { ...(value as FlatGloss) }
    } else if (typeof value === 'string') {
      flat[key.trim().toLowerCase()] = { meaning: value }
    }
  }
  return { kind: 'flat', filePath, flat }
}

function getGlossMeaning(data: GlossFileData, word: string): string {
  const key = word.trim().toLowerCase()
  if (data.kind === 'wrapped') return data.wrapped?.[key] || ''
  return (data.flat?.[key]?.meaning || '').trim()
}

function setGlossMeaning(data: GlossFileData, word: string, meaning: string): void {
  const key = word.trim().toLowerCase()
  if (data.kind === 'wrapped') {
    if (!data.wrapped) data.wrapped = {}
    data.wrapped[key] = meaning
    return
  }
  if (!data.flat) data.flat = {}
  const existing = data.flat[key] || {}
  data.flat[key] = { ...existing, meaning }
}

function getGlossPhonetic(data: GlossFileData, word: string): string {
  if (data.kind === 'wrapped') return ''
  return String(data.flat?.[word.trim().toLowerCase()]?.phonetic || '').trim()
}

function setGlossPhonetic(data: GlossFileData, word: string, phonetic: string): void {
  if (data.kind === 'wrapped') return
  const key = word.trim().toLowerCase()
  if (!data.flat) data.flat = {}
  const existing = data.flat[key] || {}
  data.flat[key] = { ...existing, phonetic }
}

function saveGlossFile(data: GlossFileData): boolean {
  const previous = fs.existsSync(data.filePath) ? fs.readFileSync(data.filePath, 'utf-8') : ''
  let next: string
  if (data.kind === 'wrapped') {
    const sorted: Record<string, string> = {}
    for (const key of Object.keys(data.wrapped || {}).sort()) sorted[key] = (data.wrapped || {})[key]
    next = `${JSON.stringify({ bookCode: data.bookCode || '', glosses: sorted }, null, 2)}\n`
  } else {
    const sorted: Record<string, FlatGloss> = {}
    for (const key of Object.keys(data.flat || {}).sort()) sorted[key] = (data.flat || {})[key]
    next = `${JSON.stringify(sorted, null, 2)}\n`
  }
  if (next === previous) return false
  fs.mkdirSync(path.dirname(data.filePath), { recursive: true })
  fs.writeFileSync(data.filePath, next)
  return true
}

function isFakePhonetic(word: string, phonetic: string): boolean {
  const inner = String(phonetic || '')
    .replace(/^\/|\/$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
  return !inner || inner === word.trim().toLowerCase()
}

function cleanPhraseMeaning(text: string): string {
  return cleanDefinition(text)
    .split('；')
    .map(part => part.replace(/[。.]+$/g, '').trim())
    .filter(Boolean)
    .join('；')
}

function dictionaryMeaning(row: SqliteWordRow | undefined): string {
  if (!row) return ''
  let entries = parseTranslationEntries(row.new_tran ?? null)
  if (!entries.length) entries = parseTranslationEntries(row.tran_memo ?? null)
  const parts: string[] = []
  for (const entry of entries) {
    const value = entry.zh.replace(/[。.]+$/g, '').trim()
    if (value && !parts.includes(value)) parts.push(value)
  }
  return parts.join('；')
}

interface RefWordInfo {
  canonical: string
  key: string
  displayWord: string
  refRaw: string
  refDef: string
  heteronymKey: string
  refMeaning: string
  row?: SqliteWordRow
  sqlUk: string
  sqlUs: string
}

interface OurRefIndex {
  baseByKey: Map<string, string>
  refByKey: Map<string, string>
}

function buildOurRefIndex(units: OurUnit[]): OurRefIndex {
  const baseByKey = new Map<string, string>()
  const refByKey = new Map<string, string>()
  for (const unit of units) {
    for (const ref of unit.words || []) {
      const key = wordKey(ref)
      const hash = ref.lastIndexOf('#')
      const base = (hash > 0 ? ref.slice(0, hash) : ref).trim().toLowerCase()
      if (!baseByKey.has(key)) baseByKey.set(key, base)
      const existing = refByKey.get(key)
      if (!existing || (!existing.includes('#') && ref.includes('#'))) {
        refByKey.set(key, ref)
      }
    }
  }
  return { baseByKey, refByKey }
}

function collectRefWords(
  refUnits: RefUnit[],
  ourIndex: OurRefIndex,
  db: ReferenceDb,
  heteronyms: HeteronymRegistry
): RefWordInfo[] {
  const byKey = new Map<string, RefWordInfo>()
  for (const unit of refUnits) {
    for (const refWord of unit.words) {
      const existingRef = ourIndex.refByKey.get(wordKey(refWord.raw))
      for (const canonical of splitReferenceWord(refWord.raw)) {
        const key = wordKey(canonical)
        if (byKey.has(key)) {
          // 同词出现在多个单元：补上更完整的释义
          const current = byKey.get(key)!
          if (!current.refDef && refWord.def) {
            current.refDef = refWord.def
            current.refMeaning = resolveRefMeaning(refWord, current.displayWord, current.canonical, db)
          }
          continue
        }
        const existingBase = ourIndex.baseByKey.get(key)
        const displayWord = (existingBase || canonical).toLowerCase()
        const row =
          db.lookupWord(displayWord) ||
          db.lookupWord(canonical) ||
          db.lookupWordByWid(refWord.wid)
        let heteronymKey = ''
        const existingParsed = existingRef ? parseUnitRefSafe(existingRef) : null
        if (existingParsed?.senseKey && lookupHeteronymSense(displayWord, existingParsed.senseKey)) {
          heteronymKey = existingParsed.senseKey
        } else if (existingRef && existingRef.includes('#')) {
          const parsed = parseUnitRefSafe(existingRef)
          if (lookupHeteronymSense(displayWord, parsed.senseKey)) heteronymKey = parsed.senseKey
        }
        if (!heteronymKey) {
          const picked = pickHeteronymSenseKey(canonical, refWord.raw, refWord.def, heteronyms)
          if (picked && lookupHeteronymSense(displayWord, picked)) heteronymKey = picked
        }
        byKey.set(key, {
          canonical,
          key,
          displayWord,
          refRaw: refWord.raw,
          refDef: refWord.def,
          heteronymKey,
          refMeaning: resolveRefMeaning(refWord, displayWord, canonical, db),
          row,
          sqlUk: formatSqlitePhonetic(row?.uk),
          sqlUs: formatSqlitePhonetic(row?.us)
        })
      }
    }
  }
  return [...byKey.values()]
}

function parseUnitRefSafe(raw: string): { word: string; senseKey: string } {
  const text = String(raw ?? '').trim()
  const index = text.lastIndexOf('#')
  if (index <= 0) return { word: text.toLowerCase(), senseKey: '' }
  return { word: text.slice(0, index).trim().toLowerCase(), senseKey: text.slice(index + 1).trim() }
}

function resolveRefMeaning(
  refWord: RefWordItem,
  displayWord: string,
  canonical: string,
  db: ReferenceDb
): string {
  const fromUnit = cleanPhraseMeaning(cleanDefinition(refWord.def))
  const row =
    db.lookupWord(displayWord) ||
    db.lookupWord(canonical) ||
    db.lookupWordByWid(refWord.wid)
  const fromDict = dictionaryMeaning(row)
  if (fromUnit && !fromUnit.includes('/')) return fromUnit
  if (fromDict) return fromDict
  return fromUnit
}

function loadHeteronymRegistry(): HeteronymRegistry {
  const registry: HeteronymRegistry = {}
  for (const [key, value] of loadHeteronyms()) {
    registry[key] = {
      word: value.word,
      senseKey: value.senseKey,
      senseLabel: value.senseLabel,
      meaning: value.meaning,
      wordClass: value.wordClass
    }
  }
  return registry
}

function fillEntryPhonetics(entry: GlobalSense, sqlUk: string, sqlUs: string, force: boolean): boolean {
  if (!sqlUk && !sqlUs) return false
  const before = JSON.stringify(entry.phonetic || {})
  const ph = entry.phonetic || {}
  const hasAny = !!(ph.g || ph.uk || ph.us)
  const distinctPair = !!sqlUk && !!sqlUs && sqlUk !== sqlUs

  if (!hasAny) {
    entry.phonetic = normalizeSenseEntry({
      ...entry,
      phonetic: distinctPair ? { uk: sqlUk, us: sqlUs } : { uk: sqlUk || sqlUs, us: sqlUs || sqlUk }
    }).phonetic
    return JSON.stringify(entry.phonetic || {}) !== before
  }

  if (distinctPair) {
    if (force) {
      entry.phonetic = normalizeSenseEntry({ ...entry, phonetic: { uk: sqlUk, us: sqlUs } }).phonetic
      return JSON.stringify(entry.phonetic || {}) !== before
    }
    if (!ph.uk || !ph.us) {
      const merged: Record<string, string> = {}
      if (ph.uk || ph.us) {
        merged.uk = ph.uk || sqlUk
        merged.us = ph.us || sqlUs
      } else {
        merged.uk = sqlUk
        merged.us = sqlUs
      }
      entry.phonetic = normalizeSenseEntry({ ...entry, phonetic: merged }).phonetic
      return JSON.stringify(entry.phonetic || {}) !== before
    }
    return false
  }

  if (force) {
    entry.phonetic = normalizeSenseEntry({
      ...entry,
      phonetic: { uk: sqlUk || sqlUs, us: sqlUs || sqlUk }
    }).phonetic
    return JSON.stringify(entry.phonetic || {}) !== before
  }
  return false
}

function fillEntryMeaning(entry: GlobalSense, info: RefWordInfo, db: ReferenceDb): boolean {
  const first = entry.meanings[0]
  const currentZh = String(first?.meaning?.zh ?? '').trim()
  if (currentZh && !isSuspiciousMeaning(currentZh)) return false
  const built = buildSenseFromSqlite(
    {
      ...(info.row || { word: info.displayWord }),
      y_sentences: db.ySentences(info.row)
    },
    info.refMeaning
  )
  const zh = built?.meanings[0]?.meaning?.zh?.trim()
  if (!zh) return false
  if (!entry.meanings.length) {
    entry.meanings = built!.meanings
  } else {
    entry.meanings[0].meaning.zh = zh
  }
  return true
}

function needsPhoneticFill(entry: GlobalSense, sqlUk: string, sqlUs: string): { missingAny: boolean; missingUk: boolean; missingUs: boolean } {
  if (!sqlUk && !sqlUs) return { missingAny: false, missingUk: false, missingUs: false }
  const ph = entry.phonetic
  if (!ph || (!ph.g && !ph.uk && !ph.us)) {
    return { missingAny: true, missingUk: false, missingUs: false }
  }
  if (sqlUk && sqlUs && sqlUk !== sqlUs) {
    return { missingAny: false, missingUk: !ph.uk, missingUs: !ph.us }
  }
  return { missingAny: false, missingUk: false, missingUs: false }
}

interface BookIssues {
  missingSenses: string[]
  missingGloss: string[]
  missingSenseMeaning: string[]
  missingPhonetic: string[]
  missingUk: string[]
  missingUs: string[]
  glossDiffCount: number
  glossDiffs: Array<{ word: string; ours: string; ref: string }>
  phoneticDiffCount: number
  phoneticDiffs: Array<{ word: string; ours: string; ref: string }>
  glossModelDiffCount: number
  glossModelDiffs: Array<{ word: string; ours: string; ref: string }>
}

interface BookFixResult {
  unitsChanged: boolean
  unitsAdded: string[]
  unitsDropped: string[]
  glossChanged: boolean
  glossAdded: number
  glossUpdated: number
  glossPruned: number
  glossPhoneticUpdated: number
  sensesAdded: number
  sensesUpdated: number
  droppedFromUnits: string[]
}

interface BookAudit {
  code: string
  name: string
  sqliteId: string
  sqliteName: string
  oursWordCount: number
  refWordCount: number
  unitDiff: BookUnitDiff
  issues: BookIssues
  fix?: BookFixResult
}

interface LexiconSummary {
  checked: number
  missingPhonetic: number
  missingUk: number
  missingUs: number
  updated: number
  added: number
}

function auditBook(
  code: string,
  ourUnits: OurUnit[],
  sqliteBook: SqliteBook,
  ourIndex: OurRefIndex,
  refWords: RefWordInfo[],
  gloss: GlossFileData,
  senses: Record<string, GlobalSense>,
  db: ReferenceDb
): BookIssues {
  const issues: BookIssues = {
    missingSenses: [],
    missingGloss: [],
    missingSenseMeaning: [],
    missingPhonetic: [],
    missingUk: [],
    missingUs: [],
    glossDiffCount: 0,
    glossDiffs: [],
    phoneticDiffCount: 0,
    phoneticDiffs: [],
    glossModelDiffCount: 0,
    glossModelDiffs: []
  }
  void ourUnits

  for (const info of refWords) {
    if (info.heteronymKey) continue
    const word = info.displayWord
    const entry = senses[word]
    if (!entry) {
      issues.missingSenses.push(word)
    } else {
      const phoneticState = needsPhoneticFill(entry, info.sqlUk, info.sqlUs)
      if (phoneticState.missingAny) issues.missingPhonetic.push(word)
      if (phoneticState.missingUk) issues.missingUk.push(word)
      if (phoneticState.missingUs) issues.missingUs.push(word)
      const firstZh = String(entry.meanings[0]?.meaning?.zh ?? '').trim()
      if (!firstZh || isSuspiciousMeaning(firstZh)) issues.missingSenseMeaning.push(word)
      const ph = entry.phonetic || {}
      const diffs: string[] = []
      if (info.sqlUk && ph.uk && ph.uk !== info.sqlUk) diffs.push(`UK ${ph.uk} ≠ ${info.sqlUk}`)
      if (info.sqlUs && ph.us && ph.us !== info.sqlUs) diffs.push(`US ${ph.us} ≠ ${info.sqlUs}`)
      if (diffs.length) {
        issues.phoneticDiffCount += 1
        if (issues.phoneticDiffs.length < 15) {
          issues.phoneticDiffs.push({ word, ours: diffs.join('; '), ref: `${info.sqlUk} / ${info.sqlUs}` })
        }
      }
    }

    const existingGloss = getGlossMeaning(gloss, word)
    if (!existingGloss) {
      issues.missingGloss.push(word)
    } else if (info.refMeaning && !meaningsEquivalent(existingGloss, info.refMeaning)) {
      issues.glossDiffCount += 1
      if (issues.glossDiffs.length < 20) {
        issues.glossDiffs.push({ word, ours: existingGloss, ref: info.refMeaning })
      }
    }
  }
  return issues
}

function fixBookData(
  code: string,
  ourUnitsBefore: OurUnit[],
  sqliteBook: SqliteBook,
  refWords: RefWordInfo[],
  gloss: GlossFileData,
  senses: Record<string, GlobalSense>,
  dirty: Set<string>,
  db: ReferenceDb,
  heteronyms: HeteronymRegistry,
  opts: CliOptions
): { units: OurUnit[]; fix: BookFixResult } {
  const rebuilt = rebuildUnitsFromReference(ourUnitsBefore, sqliteBook.units, heteronyms, {
    keepExtras: opts.keepExtras
  })
  const unitsBeforeJson = JSON.stringify(ourUnitsBefore)
  const unitsChanged = JSON.stringify(rebuilt.units) !== unitsBeforeJson
  const fix: BookFixResult = {
    unitsChanged,
    unitsAdded: rebuilt.added,
    unitsDropped: rebuilt.dropped,
    glossChanged: false,
    glossAdded: 0,
    glossUpdated: 0,
    glossPruned: 0,
    glossPhoneticUpdated: 0,
    sensesAdded: 0,
    sensesUpdated: 0,
    droppedFromUnits: rebuilt.dropped
  }

  const pruneGloss = (entries: Record<string, unknown> | undefined): number => {
    if (!entries) return 0
    let removed = 0
    for (const key of Object.keys(entries)) {
      if (!NON_HEADWORD_PHRASE_RE.test(key)) continue
      delete entries[key]
      removed += 1
    }
    return removed
  }
  if (gloss.kind === 'wrapped') fix.glossPruned += pruneGloss(gloss.wrapped)
  else fix.glossPruned += pruneGloss(gloss.flat)

  for (const info of refWords) {
    if (info.heteronymKey) continue
    const word = info.displayWord
    if (!info.refMeaning) continue

    const existingGloss = getGlossMeaning(gloss, word)
    const shouldUpdateGloss =
      !existingGloss ||
      opts.forceGloss ||
      isSuspiciousMeaning(existingGloss) ||
      !meaningsEquivalent(existingGloss, info.refMeaning)
    if (shouldUpdateGloss) {
      setGlossMeaning(gloss, word, info.refMeaning)
      if (existingGloss) fix.glossUpdated += 1
      else fix.glossAdded += 1
    }
    if (gloss.kind === 'flat') {
      const currentPhonetic = getGlossPhonetic(gloss, word)
      const target = info.sqlUk || info.sqlUs
      if (
        target &&
        (!currentPhonetic ||
          isFakePhonetic(word, currentPhonetic) ||
          (opts.forcePhonetic && currentPhonetic !== target))
      ) {
        if (currentPhonetic !== target) {
          setGlossPhonetic(gloss, word, target)
          fix.glossPhoneticUpdated += 1
        }
      }
    }

    const entry = senses[word]
    if (!entry) {
      const built = buildSenseFromSqlite(
        {
          ...(info.row || { word }),
          y_sentences: db.ySentences(info.row)
        },
        info.refMeaning
      )
      if (built) {
        senses[word] = built
        dirty.add(word)
        fix.sensesAdded += 1
      }
      continue
    }
    let entryChanged = false
    if (fillEntryPhonetics(entry, info.sqlUk, info.sqlUs, opts.forcePhonetic)) entryChanged = true
    if (fillEntryMeaning(entry, info, db)) entryChanged = true
    if (entryChanged) {
      senses[word] = normalizeSenseEntry(entry)
      dirty.add(word)
      fix.sensesUpdated += 1
    }
  }

  fix.glossChanged = saveGlossFile(gloss)
  if (fix.glossChanged && fix.glossAdded === 0 && fix.glossUpdated === 0 && !opts.forceGloss) {
    // 只有音标变化时也应计数
  }
  return { units: rebuilt.units, fix }
}

function writeUnitsBook(code: string, baseBook: Record<string, unknown>, units: OurUnit[]): void {
  const file = unitsPath(code)
  const next = { ...baseBook, units }
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`)
}

function writeRuntimeBook(code: string): void {
  const curriculum = loadCurriculumBook(code)
  const slim = curriculumToSlimWords(curriculum)
  const file = bookJsonPath(code)
  const prev = fs.existsSync(file)
    ? (JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, unknown>)
    : {}
  const next = {
    ...prev,
    code: curriculum.code,
    name: curriculum.name,
    description: curriculum.description,
    level: curriculum.level,
    targetWordCount: curriculum.targetWordCount,
    wordCount: slim.length,
    source: curriculum.source || prev.source,
    words: slim
  }
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`)
}

function processAllSenses(
  db: ReferenceDb,
  senses: Record<string, GlobalSense>,
  dirty: Set<string>,
  apply: boolean,
  force: boolean
): LexiconSummary {
  const summary: LexiconSummary = {
    checked: 0,
    missingPhonetic: 0,
    missingUk: 0,
    missingUs: 0,
    updated: 0,
    added: 0
  }
  for (const word of Object.keys(senses)) {
    const row = db.lookupWord(word)
    if (!row) continue
    const sqlUk = formatSqlitePhonetic(row.uk)
    const sqlUs = formatSqlitePhonetic(row.us)
    if (!sqlUk && !sqlUs) continue
    summary.checked += 1
    const entry = senses[word]
    const state = needsPhoneticFill(entry, sqlUk, sqlUs)
    if (state.missingAny) summary.missingPhonetic += 1
    if (state.missingUk) summary.missingUk += 1
    if (state.missingUs) summary.missingUs += 1
    if (apply && (state.missingAny || state.missingUk || state.missingUs || force)) {
      if (fillEntryPhonetics(entry, sqlUk, sqlUs, force)) {
        senses[word] = normalizeSenseEntry(entry)
        dirty.add(word)
        summary.updated += 1
      }
    }
  }
  return summary
}

function simplifyBookName(name: string): string {
  return name
    .replace(/（[^（）]*(?:新课标|试行版|新课标版|秋|春)[^（）]*）\s*$/g, '')
    .trim()
}

function inferLevel(book: SqliteBook): string {
  const level = book.levelName || ''
  const grade = (book.grade || '').replace(/年级$/, '')
  const term = /上册|必修/.test(book.name) ? '上' : /下册/.test(book.name) ? '下' : ''
  if (level === '小学' && grade) return `小学${grade}${term}`
  if (level === '初中' && grade) return `初中${grade}${term}`
  if (level === '高中') return '高中'
  return level || '英语'
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    books: [],
    fix: false,
    keepExtras: false,
    forceGloss: false,
    forcePhonetic: false,
    allSenses: false,
    listBooks: false,
    help: false
  }
  const takeValue = (index: number, flag: string): [string, number] => {
    const value = argv[index + 1]
    if (!value || value.startsWith('--')) throw new Error(`${flag} 需要参数`)
    return [value, index + 1]
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      opts.help = true
    } else if (arg === '--fix') {
      opts.fix = true
    } else if (arg === '--keep-extras') {
      opts.keepExtras = true
    } else if (arg === '--force-gloss') {
      opts.forceGloss = true
    } else if (arg === '--force-phonetic') {
      opts.forcePhonetic = true
    } else if (arg === '--all-senses') {
      opts.allSenses = true
    } else if (arg === '--list-books') {
      opts.listBooks = true
    } else if (arg === '--sqlite') {
      const [value, next] = takeValue(i, '--sqlite')
      opts.sqlite = value
      i = next
    } else if (arg === '--out') {
      const [value, next] = takeValue(i, '--out')
      opts.out = value
      i = next
    } else if (arg === '--import' || arg === '--import-book') {
      const [value, next] = takeValue(i, arg)
      opts.importSpec = value
      i = next
    } else if (arg === '--name') {
      const [value, next] = takeValue(i, '--name')
      opts.importName = value
      i = next
    } else if (arg === '--level') {
      const [value, next] = takeValue(i, '--level')
      opts.importLevel = value
      i = next
    } else if (arg === '--description') {
      const [value, next] = takeValue(i, '--description')
      opts.importDescription = value
      i = next
    } else if (arg.startsWith('--')) {
      throw new Error(`未知参数: ${arg}`)
    } else {
      for (const part of arg.split(',')) {
        if (part.trim()) opts.books.push(part.trim())
      }
    }
  }
  return opts
}

function printHelp(): void {
  const lines = [
    '用 zhiyuwords.sqlite 校对 / 补全词书与全局词典',
    '',
    '用法（在 server/ 下）:',
    '  npm run sqlite:check                         审计（默认全部映射词书）',
    '  npm run sqlite:check -- pep-g5a-2026 jt-g6a-2027  只审计指定词书',
    '  npm run sqlite:check -- --list-books         查看 SQLite 人教 PEP/精通/冀教词书清单',
    '  npm run sqlite:fix -- pep-g5a-2026 jt-g6a-2027    修正单元、gloss 种子、全局音标/缺词',
    '  npm run sqlite:fix -- --all-senses           同时补全整个全局词典的英美音标',
    '  npm run sqlite:check -- --import <sqliteId>:<code> [--name 名称] [--level 级别] [--description 描述]',
    '',
    '选项:',
    '  --sqlite <path>     指定 sqlite 文件',
    '  --out <dir>         指定报告输出目录',
    '  --keep-extras       保留参考书没有的旧词（默认删除并写报告）',
    '  --force-gloss       强制用参考释义覆盖 gloss 种子',
    '  --force-phonetic    强制用参考音标覆盖已有英美音标',
    '  --all-senses        补全范围扩大到整个全局词典',
    '  --list-books        列出 SQLite 参考词书',
    '  --import <id>:<code> 导入一本新词书',
    '  -h, --help          显示帮助'
  ]
  console.log(lines.join('\n'))
}

function fmtList(items: string[], limit = 40): string {
  if (!items.length) return '无'
  const head = items.slice(0, limit).join('、')
  return items.length > limit ? `${head} …（共 ${items.length} 个）` : head
}

function renderMarkdown(report: {
  mode: string
  generatedAt: string
  sqlitePath: string
  books: BookAudit[]
  candidates: CandidateBook[]
  lexicon?: LexiconSummary
}): string {
  const lines: string[] = []
  lines.push('# zhiyuwords.sqlite 校对报告')
  lines.push('')
  lines.push(`- 生成时间：${report.generatedAt}`)
  lines.push(`- 参考库：${report.sqlitePath}`)
  lines.push(`- 模式：${report.mode}`)
  lines.push('')
  lines.push('## 汇总')
  lines.push('')
  lines.push('| 词书 | 参考书 | 我们/参考词数 | 缺词 | 多词/错位词 | 单元一致 | 缺义项 | 缺音标(英美) | 缺 gloss | 需校对 gloss |')
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const book of report.books) {
    const diff = book.unitDiff
    const issues = book.issues
    const mismatchUnit = diff.units.filter(unit => !unit.match).length
    const missingUkUs = issues.missingUk.length + issues.missingUs.length
    lines.push(
      `| ${book.code} | ${book.sqliteName} | ${book.oursWordCount}/${book.refWordCount} | ${diff.missing.length} | ${diff.extras.length} | ${diff.match ? '是' : `否（${mismatchUnit}/${diff.units.length} 单元不一致）`} | ${issues.missingSenses.length} | ${issues.missingPhonetic.length}${issues.missingUk.length || issues.missingUs.length ? ` / 英${issues.missingUk.length} 美${issues.missingUs.length}` : ''} | ${issues.missingGloss.length} | ${issues.glossDiffCount} |`
    )
  }
  lines.push('')

  for (const book of report.books) {
    const diff = book.unitDiff
    const fix = book.fix
    lines.push(`## ${book.code} — ${book.name}`)
    lines.push('')
    lines.push(`- SQLite：${book.sqliteId}《${book.sqliteName}》`)
    if (diff.match) {
      lines.push('- 单元：与参考书一致')
    } else {
      lines.push(`- 单元：${diff.units.filter(unit => !unit.match).length}/${diff.units.length} 个不一致`)
      for (const unit of diff.units) {
        if (unit.match) continue
        lines.push(
          `  - Unit ${unit.index + 1}（${unit.ourTitle || '—'} vs ${unit.refTitle}）：我们 ${unit.oursCount}，参考 ${unit.refCount}` +
            `${unit.missing.length ? `；缺 ${fmtList(unit.missing)}` : ''}` +
            `${unit.movedIn.length ? `；错位待移入 ${fmtList(unit.movedIn)}` : ''}` +
            `${unit.movedOut.length ? `；错位待移出 ${fmtList(unit.movedOut)}` : ''}` +
            `${unit.extra.length ? `；多 ${fmtList(unit.extra)}` : ''}` +
            `${unit.orderDiff ? '；词序不同' : ''}`
        )
      }
      if (diff.extraUnits.length) {
        lines.push(`  - 多出单元：${diff.extraUnits.map(unit => `${unit.id}(${unit.title}, ${unit.words.length}词)`).join('、')}`)
      }
    }
    if (book.issues.missingSenses.length) lines.push(`- 全局词典缺词条：${fmtList(book.issues.missingSenses)}`)
    if (book.issues.missingSenseMeaning.length) lines.push(`- 全局词典缺中文释义：${fmtList(book.issues.missingSenseMeaning)}`)
    if (book.issues.missingPhonetic.length) lines.push(`- 缺音标：${fmtList(book.issues.missingPhonetic)}`)
    if (book.issues.missingUk.length) lines.push(`- 缺英音：${fmtList(book.issues.missingUk)}`)
    if (book.issues.missingUs.length) lines.push(`- 缺美音：${fmtList(book.issues.missingUs)}`)
    if (book.issues.missingGloss.length) lines.push(`- gloss 种子缺词：${fmtList(book.issues.missingGloss)}`)
    if (book.issues.glossDiffCount) {
      lines.push(`- gloss 释义与参考不一致：${book.issues.glossDiffCount} 条`)
      for (const item of book.issues.glossDiffs.slice(0, 8)) {
        lines.push(`  - ${item.word}：我们「${item.ours}」→ 参考「${item.ref}」`)
      }
    }
    if (book.issues.phoneticDiffCount) {
      lines.push(`- 音标写法与参考不同（仅报告）：${book.issues.phoneticDiffCount} 条`)
    }
    if (fix) {
      lines.push(
        `- 修复：单元${fix.unitsChanged ? '已重建' : '未变'}（新增 ${fix.unitsAdded.length}，删除 ${fix.droppedFromUnits.length}）；gloss +${fix.glossAdded}/~${fix.glossUpdated}/删${fix.glossPruned}/音标 ${fix.glossPhoneticUpdated}；义项 +${fix.sensesAdded}/~${fix.sensesUpdated}`
      )
      if (fix.droppedFromUnits.length) lines.push(`  - 从单元删除：${fmtList(fix.droppedFromUnits)}`)
    }
    lines.push('')
  }

  if (report.lexicon) {
    lines.push('## 全局词典音标补全')
    lines.push('')
    lines.push(
      `- 检查 ${report.lexicon.checked} 条；缺音标 ${report.lexicon.missingPhonetic}；缺英音 ${report.lexicon.missingUk}；缺美音 ${report.lexicon.missingUs}；本次更新 ${report.lexicon.updated}`
    )
    lines.push('')
  }

  lines.push('## SQLite 中尚未映射到词书的参考书')
  lines.push('')
  lines.push('| sqliteId | 参考书 | 分类 | 级别 | 主单元 | 主词数(去重) | 状态 |')
  lines.push('| --- | --- | --- | --- | --- | --- | --- |')
  for (const item of report.candidates) {
    lines.push(
      `| ${item.id} | ${item.name} | ${item.categoryName}${item.legacy ? '（旧）' : ''} | ${item.levelName}${item.grade ? ` ${item.grade}` : ''} | ${item.mainUnitCount} | ${item.mainWordCount}(${item.uniqueWordCount}) | ${item.mappedCode ? `已映射 ${item.mappedCode}` : '可导入'} |`
    )
  }
  lines.push('')
  return `${lines.join('\n')}\n`
}

function writeReports(
  outDir: string,
  report: {
    mode: string
    generatedAt: string
    sqlitePath: string
    books: BookAudit[]
    candidates: CandidateBook[]
    lexicon?: LexiconSummary
  }
): { json: string; md: string } {
  fs.mkdirSync(outDir, { recursive: true })
  const jsonFile = path.join(outDir, 'sqlite-audit.json')
  const mdFile = path.join(outDir, 'sqlite-audit.md')
  fs.writeFileSync(jsonFile, `${JSON.stringify(report, null, 2)}\n`)
  fs.writeFileSync(mdFile, renderMarkdown(report))
  return { json: jsonFile, md: mdFile }
}

function resolveSqlitePath(opts: CliOptions): string {
  if (opts.sqlite) {
    const file = path.resolve(opts.sqlite)
    if (!fs.existsSync(file)) throw new Error(`找不到 SQLite 文件: ${file}`)
    return file
  }
  for (const candidate of DEFAULT_SQLITE_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate
  }
  throw new Error(
    `找不到参考词库 zhiyuwords.sqlite。请放到以下任一位置或使用 --sqlite 指定：\n  ${DEFAULT_SQLITE_CANDIDATES.join('\n  ')}`
  )
}

function printCandidates(candidates: CandidateBook[]): void {
  const mapped = candidates.filter(item => item.mappedCode)
  const unmapped = candidates.filter(item => !item.mappedCode)
  console.log(`SQLite 人教 PEP / 精通 / 冀教相关词书：已映射 ${mapped.length} 本，未映射 ${unmapped.length} 本`)
  console.log('\n未映射（可导入）：')
  for (const item of unmapped) {
    console.log(
      `  ${item.id.padEnd(26)} ${item.levelName}${item.grade ? ' ' + item.grade : ''} | ${item.categoryName}${item.legacy ? '(旧)' : ''} | 主单元 ${item.mainUnitCount} / ${item.uniqueWordCount} 词 | ${item.name}`
    )
  }
}

function runImport(
  db: ReferenceDb,
  spec: string,
  opts: CliOptions,
  senses: Record<string, GlobalSense>,
  dirty: Set<string>
): void {
  const parts = spec.split(/[:=]/)
  if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) {
    throw new Error('--import 格式应为 <sqliteId>:<code>，例如 superword_book756:pep-g5b-2026')
  }
  const [sqliteId, code] = parts.map(part => part.trim())
  if (fs.existsSync(unitsPath(code))) {
    throw new Error(`词书 ${code} 已存在：${unitsPath(code)}（已有词书请用 --fix）`)
  }
  const sqliteBook = db.getBook(sqliteId)
  if (!sqliteBook) throw new Error(`SQLite 中找不到书: ${sqliteId}`)
  if (!sqliteBook.units.length) throw new Error(`参考书 ${sqliteId} 没有可导入的主单元（Unit N / Starter Unit / Welcome Unit）`)
  const heteronyms = loadHeteronymRegistry()
  const rebuilt = rebuildUnitsFromReference([], sqliteBook.units, heteronyms)
  const uniqueCount = new Set(rebuilt.units.flatMap(unit => unit.words.map(word => wordKey(word)))).size
  const name = opts.importName || simplifyBookName(sqliteBook.name)
  const level = opts.importLevel || inferLevel(sqliteBook)
  const description =
    opts.importDescription ||
    `整理自 zhiyuwords.sqlite《${sqliteBook.name}》。单元词表供词汇练习；课文练习需另配。`
  const curriculum: CurriculumBook & Record<string, unknown> = {
    code,
    name,
    description,
    level,
    targetWordCount: uniqueCount,
    source: `zhiyuwords-sqlite:${sqliteBook.id}`,
    listSource: 'zhiyuwords-sqlite',
    units: rebuilt.units
  }
  fs.writeFileSync(unitsPath(code), `${JSON.stringify(curriculum, null, 2)}\n`)

  const gloss: GlossFileData = { kind: 'flat', filePath: glossFilePath(code), flat: {} }
  const pseudoUnits: OurUnit[] = rebuilt.units
  const ourIndex = buildOurRefIndex(pseudoUnits)
  const refWords = collectRefWords(sqliteBook.units, ourIndex, db, heteronyms)
  const fix = fixBookData(
    code,
    [],
    sqliteBook,
    refWords,
    gloss,
    senses,
    dirty,
    db,
    heteronyms,
    { ...opts, fix: true }
  )
  void fix
  writeRuntimeBook(code)

  console.log(`已导入 ${code}: ${name}（${level}，${uniqueCount} 词，${rebuilt.units.length} 个单元）`)
  console.log(`  units: ${unitsPath(code)}`)
  console.log(`  gloss: ${gloss.filePath}`)
  console.log(`  book : ${bookJsonPath(code)}`)
  console.log('')
  console.log('还需要登记到产品目录后才会出现在客户端：')
  console.log(`  - server/src/data/vocabulary/index.ts: VOCABULARY_BOOK_CODES / FREE_BOOK_CODES 加入 '${code}'`)
  console.log(`  - server/scripts/vocabulary-import/curriculum.ts: defaultListSource 加 '${code}': 'zhiyuwords-sqlite'`)
  console.log(`  - appx/pages/books/books.uvue: GROUP_CODES 对应分组加入 '${code}'`)
  console.log(`  - 同步数据库: npm run tongbu:cishu -- --force ${code}`)
}

function main(): void {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    printHelp()
    return
  }
  if (opts.listBooks) {
    const db = new ReferenceDb(resolveSqlitePath(opts))
    try {
      printCandidates(db.listCandidates())
    } finally {
      db.close()
    }
    return
  }

  const sqlitePath = resolveSqlitePath(opts)
  const db = new ReferenceDb(sqlitePath)
  const heteronyms = loadHeteronymRegistry()
  clearSensesCache()
  const senses = loadSourceSenses()
  const dirty = new Set<string>()
  const outDir = opts.out ? path.resolve(opts.out) : REPORT_DIR
  if (opts.fix) {
    for (const key of Object.keys(senses)) {
      if (!NON_HEADWORD_PHRASE_RE.test(key)) continue
      delete senses[key]
      dirty.add(key)
    }
  }

  try {
    if (opts.importSpec) {
      runImport(db, opts.importSpec, opts, senses, dirty)
      if (dirty.size) saveGlobalSenseShards(senses, dirty)
      return
    }

    const allCodes = Object.keys(SQLITE_BOOK_REFS)
    const selected = opts.books.length ? opts.books : allCodes
    for (const code of selected) {
      if (!SQLITE_BOOK_REFS[code]) {
        throw new Error(`未知词书: ${code}（可用: ${allCodes.join(', ')}）`)
      }
    }

    const audits: BookAudit[] = []
    const fixedCodes: string[] = []
    for (const code of selected) {
      const sqliteId = SQLITE_BOOK_REFS[code]
      const sqliteBook = db.getBook(sqliteId)
      if (!sqliteBook) throw new Error(`${code}: SQLite 找不到参考书 ${sqliteId}`)
      const file = unitsPath(code)
      if (!fs.existsSync(file)) throw new Error(`${code}: 找不到单元表 ${file}`)
      const baseBook = JSON.parse(fs.readFileSync(file, 'utf-8')) as CurriculumBook & Record<string, unknown>
      const ourUnitsBefore = (baseBook.units || []) as OurUnit[]
      const ourIndex = buildOurRefIndex(ourUnitsBefore)
      const refWords = collectRefWords(sqliteBook.units, ourIndex, db, heteronyms)
      const gloss = loadGlossFile(code)

      let ourUnits = ourUnitsBefore
      let fix: BookFixResult | undefined
      if (opts.fix) {
        const result = fixBookData(
          code,
          ourUnitsBefore,
          sqliteBook,
          refWords,
          gloss,
          senses,
          dirty,
          db,
          heteronyms,
          opts
        )
        ourUnits = result.units
        fix = result.fix
        const targetWordCount = new Set(
          ourUnits.flatMap(unit => unit.words.map(word => wordKey(word)))
        ).size
        const targetChanged = baseBook.targetWordCount !== targetWordCount
        if (targetChanged) baseBook.targetWordCount = targetWordCount
        if (fix.unitsChanged || targetChanged) {
          fix.unitsChanged = true
          writeUnitsBook(code, baseBook, ourUnits)
          writeRuntimeBook(code)
          fixedCodes.push(code)
        } else if (fix.sensesAdded || fix.sensesUpdated) {
          fixedCodes.push(code)
        }
      }

      const unitDiff = compareOurUnitsWithReference(ourUnits, sqliteBook.units)
      const issues = auditBook(code, ourUnits, sqliteBook, ourIndex, refWords, gloss, senses, db)
      const oursWordCount = new Set(ourUnits.flatMap(unit => unit.words.map(word => wordKey(word)))).size
      const refWordCount = new Set(
        refWords.map(info => info.key)
      ).size
      audits.push({
        code,
        name: baseBook.name || code,
        sqliteId,
        sqliteName: sqliteBook.name,
        oursWordCount,
        refWordCount,
        unitDiff,
        issues,
        ...(fix ? { fix } : {})
      })
    }

    let lexicon: LexiconSummary | undefined
    if (opts.allSenses) {
      lexicon = processAllSenses(db, senses, dirty, opts.fix, opts.forcePhonetic)
    }
    if (opts.fix && dirty.size) saveGlobalSenseShards(senses, dirty)

    const report = {
      mode: opts.fix ? 'fix' : 'audit',
      generatedAt: new Date().toISOString(),
      sqlitePath,
      books: audits,
      candidates: db.listCandidates(),
      ...(lexicon ? { lexicon } : {})
    }
    const files = writeReports(outDir, report)

    console.log(`参考库: ${sqlitePath}`)
    for (const book of audits) {
      const diff = book.unitDiff
      const issues = book.issues
      const missingPhoneticCount = new Set([
        ...issues.missingPhonetic,
        ...issues.missingUk,
        ...issues.missingUs
      ]).size
      const status = !diff.match || issues.missingSenses.length || issues.missingGloss.length || missingPhoneticCount || issues.missingSenseMeaning.length
        ? '需校对'
        : 'OK'
      console.log(
        `${book.code.padEnd(16)} ${String(book.oursWordCount).padStart(3)}/${String(book.refWordCount).padEnd(3)}词 | 单元${diff.match ? '一致' : `不一致(缺${diff.missing.length}/多${diff.extras.length})`} | 义项缺${issues.missingSenses.length} 音标缺${missingPhoneticCount} | gloss缺${issues.missingGloss.length} 差${issues.glossDiffCount} | ${status}`
      )
      if (book.fix) {
        const fix = book.fix
        console.log(
          `  ↳ 修复: 单元${fix.unitsChanged ? `重建(+${fix.unitsAdded.length}/-${fix.droppedFromUnits.length})` : '未变'} gloss +${fix.glossAdded}/~${fix.glossUpdated} 音标${fix.glossPhoneticUpdated} 义项 +${fix.sensesAdded}/~${fix.sensesUpdated}`
        )
      }
    }
    if (lexicon) {
      console.log(
        `全局词典音标: 检查${lexicon.checked} 缺${lexicon.missingPhonetic} 缺英${lexicon.missingUk} 缺美${lexicon.missingUs} 更新${lexicon.updated}`
      )
    }
    const unmapped = report.candidates.filter(item => !item.mappedCode)
    console.log(`\n未映射的 SQLite 人教 PEP/精通/冀教参考书: ${unmapped.length} 本（可用 --list-books 查看）`)
    console.log(`报告: ${files.md}`)
    console.log(`      ${files.json}`)
    if (opts.fix && fixedCodes.length) {
      console.log('\n已修改本地数据。同步数据库请执行：')
      console.log(`  npm run tongbu:cishu -- --force ${fixedCodes.join(' ')}`)
      console.log('  npm run test:vocabulary')
    }
  } finally {
    db.close()
  }
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
