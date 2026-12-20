/**
 * 统一课表原料：每本书一份 units.json。
 * 路径：data/runtime/english/units/<code>.json（随 Docker 镜像发布，运行时接口直接读取）
 */
import fs from 'fs'
import path from 'path'
import { VOCABULARY_BOOK_CODES } from '../../src/data/vocabulary'
import {
  identitySenseKey,
  lookupHeteronymSense,
  wordRef
} from '../../src/data/vocabulary/heteronyms'
import type { WordData } from '../../src/data/vocabulary/types'
import { UNITS_DIR, unitsPath } from '../../src/data/vocabulary/curriculum-units'
import { BOOKS_DIR, SERVER_ROOT, TMP_DIR } from './book-lexicon-paths'
import { entryKindOf } from '../../src/utils/word-kind'
import { flattenKewBook, type KewBookSource, type KewCatalog, type KewUnit } from './parse-kew'

export { UNITS_DIR, unitsPath }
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

export function bookJsonPath(code: string): string {
  return path.join(BOOKS_DIR, `${code}.json`)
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
    throw new Error(`缺少单元表: ${file}（先 --init 或手写 units，再 cishu:bianpai）`)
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
  return prependZhiyuTestUnits(code, book)
}

/** 测试单元不写进生成课表，避免下次 zhiyu:build 被冲掉。接口读取时放到最前面。 */
function prependZhiyuTestUnits(code: string, book: CurriculumBook): CurriculumBook {
  if (code !== 'zhiyu-a1' && book.code !== 'zhiyu-a1') return book
  const testFile = path.join(UNITS_DIR, 'zhiyu-a1-test.json')
  if (!fs.existsSync(testFile)) return book
  const test = JSON.parse(fs.readFileSync(testFile, 'utf-8')) as { units?: CurriculumBook['units'] }
  const extra = test.units || []
  if (!extra.length) return book
  return { ...book, units: [...extra, ...(book.units || [])] }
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
    const senseKey = o?.senseKey || w.senseKey
    const senseLabel = o?.senseLabel || w.senseLabel
    const heteronym = lookupHeteronymSense(w.word, senseKey)
    const tags = [...w.tags.filter(t => !t.startsWith('src:list=') && !t.startsWith('sense:')), `src:list=${list}`]
    if (senseKey) tags.push(`sense:${senseKey}`)
    const row: WordData = { word: w.word, kind: entryKindOf(w.word), tags }
    if (senseKey) row.senseKey = senseKey
    if (senseLabel) row.senseLabel = senseLabel
    if (heteronym) {
      row.meaning = heteronym.meaning
      row.englishMeaning = heteronym.englishMeaning
      row.senseLabel = heteronym.senseLabel
      if (heteronym.phonetic) row.phonetic = heteronym.phonetic
      row.topic = heteronym.topic as WordData['topic']
      row.contentType = heteronym.contentType as WordData['contentType']
      row.cefr = heteronym.cefr as WordData['cefr']
      row.examples = heteronym.examples.map(example => ({
        en: example.en,
        role: example.role || 'basic',
        ...(example.zh ? { zh: example.zh } : {})
      }))
      row.exampleSentence = heteronym.examples[0]?.en
    } else if (w.meaning || w.englishMeaning) {
      if (w.meaning) row.meaning = w.meaning
      if (w.englishMeaning) row.englishMeaning = w.englishMeaning
    }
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
  fs.mkdirSync(UNITS_DIR, { recursive: true })
  const file = unitsPath(book.code)
  fs.writeFileSync(file, `${JSON.stringify(book, null, 2)}\n`)
  return file
}

export { VOCABULARY_BOOK_CODES }
