/**
 * 统一词书维护源：每本书一份，只含单元规划、学习顺序和少量选义提示。
 * 路径：data/build/english/books/<类型>/<版本或套系>/<code>.json
 */
import fs from 'fs'
import path from 'path'
import { ENGLISH_BOOKS_BUILD } from '../../src/data/paths'
import { VOCABULARY_BOOK_CODES } from '../../src/data/vocabulary'
import { identitySenseKey, wordRef } from '../../src/data/vocabulary/heteronyms'
import { bookRuntimePath, bookSourcePath } from '../../src/data/vocabulary/book-layout'
import type { WordData } from '../../src/data/vocabulary/types'
import { SERVER_ROOT, TMP_DIR } from './book-lexicon-paths'
import { flattenKewBook, type KewBookSource, type KewCatalog, type KewUnit } from './parse-kew'

export const UNITS_DIR = ENGLISH_BOOKS_BUILD
export const BIANPAI_REPORT_DIR = path.join(TMP_DIR, 'bianpai')

export interface SenseOverride {
  senseKey: string
  senseLabel?: string
}

export interface CurriculumBook extends KewBookSource {
  listSource?: string
  source?: string
  senseOverrides?: Record<string, SenseOverride>
}

export function unitsPath(code: string): string {
  return bookSourcePath(code)
}

export function bookJsonPath(code: string): string {
  return bookRuntimePath(code)
}

export function defaultListSource(code: string): string {
  if (/^(jj|xsw|re|od|pu)-/.test(code)) return 'zhiyuwords-sqlite'
  const map: Record<string, string> = {
    kew1200: 'kew-toc',
    kew4500: 'kew4500-word-lists',
    kew7200: 'kew7200-toc',
    'mse-ket': 'cambridge-mse',
    'mse-pet': 'cambridge-mse',
    zhongkao: 'kylebing-junior',
    gaokao: 'kylebing-senior',
    cet4: 'cnexam-cet4',
    cet6: 'cnexam-cet6',
    'pep-g3a-2024': 'pep-primary-ss-aihu',
    'pep-g3b-2025': 'pep-primary-ss-aihu',
    'pep-g4a-2025': 'pep-primary-ss-aihu',
    'pep-g4b-2026': 'pep-primary-ss-aihu',
    'pep-g5a-2026': 'pep-primary-ss-aihu',
    'pep-g1a-2024': 'zhiyuwords-sqlite',
    'pep-g1b-2025': 'zhiyuwords-sqlite',
    'pep-g2a-2025': 'zhiyuwords-sqlite',
    'pep-g2b-2026': 'zhiyuwords-sqlite',
    'pep-g5b-2027': 'zhiyuwords-sqlite',
    'pep-g6a-2027': 'zhiyuwords-sqlite',
    'pep-j7a-2024': 'zhiyuwords-sqlite',
    'pep-j7b-2025': 'zhiyuwords-sqlite',
    'pep-j8a-2025': 'zhiyuwords-sqlite',
    'pep-j8b-2026': 'zhiyuwords-sqlite',
    'pep-j9a-2026': 'zhiyuwords-sqlite',
    'pep-j9b-2027': 'zhiyuwords-sqlite',
    'pep-s-b1': 'zhiyuwords-sqlite',
    'pep-s-b2': 'zhiyuwords-sqlite',
    'pep-s-b3': 'zhiyuwords-sqlite',
    'pep-s-x1': 'zhiyuwords-sqlite',
    'pep-s-x2': 'zhiyuwords-sqlite',
    'pep-s-x3': 'zhiyuwords-sqlite',
    'pep-s-x4': 'zhiyuwords-sqlite',
    'jt-g3a-2024': 'kb-md',
    'jt-g3b-2025': 'kb-md',
    'jt-g4a-2025': 'kb-md',
    'jt-g1a-2024': 'zhiyuwords-sqlite',
    'jt-g1b-2025': 'zhiyuwords-sqlite',
    'jt-g2a-2025': 'zhiyuwords-sqlite',
    'jt-g2b-2026': 'zhiyuwords-sqlite',
    'jt-g4b-2026': 'zhiyuwords-sqlite',
    'jt-g5a-2026': 'zhiyuwords-sqlite',
    'jt-g6a-2027': 'zhiyuwords-sqlite'
  }
  return map[code] || code
}

export function loadCurriculumBook(code: string): CurriculumBook {
  const file = unitsPath(code)
  if (!fs.existsSync(file)) {
    throw new Error(`缺少词书维护源: ${file}`)
  }
  const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as CurriculumBook | KewCatalog
  if ('books' in raw && Array.isArray((raw as KewCatalog).books)) {
    const catalog = raw as KewCatalog
    const hit = catalog.books.find(b => b.code === code) || catalog.books[0]
    if (!hit) throw new Error(`${file} 中没有书 ${code}`)
    return {
      ...hit,
      source: catalog.source,
      listSource: defaultListSource(code)
    }
  }
  const book = raw as CurriculumBook
  if (!book.code) book.code = code
  if (!book.listSource) book.listSource = defaultListSource(code)
  return book
}

export function resolveBookCodes(argv: string[]): string[] {
  const args = argv.filter(a => !a.startsWith('--') && !a.endsWith('.ts') && !/[\\/]/.test(a))
  if (!args.length) return [...VOCABULARY_BOOK_CODES]
  return args
}

export function curriculumToSlimWords(book: CurriculumBook): WordData[] {
  const { words } = flattenKewBook(book)
  const list = book.listSource || defaultListSource(book.code)
  const overrides = book.senseOverrides || {}
  return words.map(w => {
    const o = overrides[w.word]
    // flattenKewBook 已带单元级选义（如 fly#insect / watch#n）；只有它没给提示时才用词级兜底。
    const senseKey = w.senseKey || o?.senseKey
    const senseLabel = w.senseLabel || o?.senseLabel
    const tags = [...w.tags.filter(t => !t.startsWith('src:list=') && !t.startsWith('sense:')), `src:list=${list}`]
    if (senseKey) tags.push(`sense:${senseKey}`)
    // 书只保存顺序、单元和选义提示；词义、音标、例句一律由词典补齐。
    const row: WordData = { word: w.word, tags }
    if (senseKey) row.senseKey = senseKey
    if (senseLabel) row.senseLabel = senseLabel
    return row
  })
}

function unitIdFromTags(tags: string[] | undefined): string | null {
  const hit = (tags || []).find(
    t => t.startsWith('kew-unit:') || t.startsWith('unit:') || t.startsWith('lesson:')
  )
  if (!hit) return null
  return hit.slice(hit.indexOf(':') + 1)
}

/** 从现有成品课表导出单元表 */
export function bookJsonToCurriculum(code: string, opts: { unitSize?: number } = {}): CurriculumBook {
  const unitSize = opts.unitSize ?? 20
  const file = bookJsonPath(code)
  if (!fs.existsSync(file)) throw new Error(`缺少成品书: ${file}`)
  const book = JSON.parse(fs.readFileSync(file, 'utf-8')) as {
    code?: string
    name?: string
    description?: string
    level?: string
    targetWordCount?: number
    source?: string
    words: WordData[]
  }

  const words = book.words || []
  const hasUnitTags = words.some(w => unitIdFromTags(w.tags))
  const units: KewUnit[] = []

  if (hasUnitTags) {
    const order: string[] = []
    const map = new Map<string, string[]>()
    for (const item of words) {
      const word = item.word.trim().toLowerCase()
      if (!word) continue
      const id = unitIdFromTags(item.tags) || 'u1'
      if (!map.has(id)) {
        map.set(id, [])
        order.push(id)
      }
      const list = map.get(id)!
      const ref = wordRef(word, identitySenseKey(word, item.senseKey))
      if (!list.includes(ref)) list.push(ref)
    }
    for (const id of order) {
      units.push({ id, title: `Unit ${id}`, words: map.get(id)! })
    }
  } else {
    for (let i = 0; i < words.length; i += unitSize) {
      const chunk = words.slice(i, i + unitSize)
      const id = `u${Math.floor(i / unitSize) + 1}`
      const list: string[] = []
      for (const item of chunk) {
        const word = item.word.trim().toLowerCase()
        if (!word) continue
        const ref = wordRef(word, identitySenseKey(word, item.senseKey))
        if (list.includes(ref)) continue
        list.push(ref)
      }
      units.push({ id, title: `Unit ${Math.floor(i / unitSize) + 1}`, words: list })
    }
  }

  const out: CurriculumBook = {
    code: book.code || code,
    name: book.name || code,
    description: book.description || '',
    level: book.level || '',
    targetWordCount: book.targetWordCount || words.length,
    source: book.source,
    listSource: defaultListSource(code),
    units
  }
  return out
}

export function saveCurriculumBook(book: CurriculumBook) {
  const file = unitsPath(book.code)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(book, null, 2)}\n`)
  return file
}

export { VOCABULARY_BOOK_CODES }
