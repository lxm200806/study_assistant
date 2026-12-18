import fs from 'fs'
import path from 'path'
import type { BookData, WordData } from './types'
import { ENGLISH_RUNTIME } from '../paths'

// JSON 词库在 server/data/runtime/english/books（构建脚本输出）
const BOOKS_DIR = path.join(ENGLISH_RUNTIME, 'books')

function loadBookJson(code: string): BookData | null {
  const file = path.join(BOOKS_DIR, `${code}.json`)
  if (!fs.existsSync(file)) return null

  const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as BookData & { words: WordData[] }
  return {
    code: raw.code,
    name: raw.name,
    description: raw.description,
    level: raw.level,
    targetWordCount: raw.targetWordCount,
    words: raw.words
  }
}

// 回退：内置 TS 词库（无 JSON 时使用）
import { zhongkaoBook as zhongkaoFallback } from './zhongkao'
import { gaokaoBook as gaokaoFallback } from './gaokao'

const fallbacks: Record<string, BookData> = {
  zhongkao: zhongkaoFallback,
  gaokao: gaokaoFallback
}

/** 注册顺序：人教 PEP 小学 → 人教 PEP 初中 → 人教 PEP 高中 → 人教精通小学 → MSE → 中高考 → 四六级 → KEW */
export const VOCABULARY_BOOK_CODES = [
  'pep-g1a-2024',
  'pep-g1b-2025',
  'pep-g2a-2025',
  'pep-g2b-2026',
  'pep-g3a-2024',
  'pep-g3b-2025',
  'pep-g4a-2025',
  'pep-g4b-2026',
  'pep-g5a-2026',
  'pep-g5b-2027',
  'pep-g6a-2027',
  'pep-j7a-2024',
  'pep-j7b-2025',
  'pep-j8a-2025',
  'pep-j8b-2026',
  'pep-j9a-2026',
  'pep-j9b-2027',
  'pep-s-b1',
  'pep-s-b2',
  'pep-s-b3',
  'pep-s-x1',
  'pep-s-x2',
  'pep-s-x3',
  'pep-s-x4',
  'jt-g1a-2024',
  'jt-g1b-2025',
  'jt-g2a-2025',
  'jt-g2b-2026',
  'jt-g3a-2024',
  'jt-g3b-2025',
  'jt-g4a-2025',
  'jt-g4b-2026',
  'jt-g5a-2026',
  'jt-g6a-2027',
  'mse-ket',
  'mse-pet',
  'zhongkao',
  'gaokao',
  'cet4',
  'cet6',
  'kew1200',
  'kew4500',
  'kew7200',
  // 知语自研主题词书（全局词典按 CEFR 分册、主题分单元）
  'zhiyu-a1',
  'zhiyu-a2',
  'zhiyu-b1',
  'zhiyu-b2',
  'zhiyu-c1',
  'zhiyu-c2'
] as const

/** 所有词书免费开放（无需会员） */
export const FREE_BOOK_CODES = [
  'pep-g1a-2024',
  'pep-g1b-2025',
  'pep-g2a-2025',
  'pep-g2b-2026',
  'pep-g3a-2024',
  'pep-g3b-2025',
  'pep-g4a-2025',
  'pep-g4b-2026',
  'pep-g5a-2026',
  'pep-g5b-2027',
  'pep-g6a-2027',
  'pep-j7a-2024',
  'pep-j7b-2025',
  'pep-j8a-2025',
  'pep-j8b-2026',
  'pep-j9a-2026',
  'pep-j9b-2027',
  'pep-s-b1',
  'pep-s-b2',
  'pep-s-b3',
  'pep-s-x1',
  'pep-s-x2',
  'pep-s-x3',
  'pep-s-x4',
  'jt-g1a-2024',
  'jt-g1b-2025',
  'jt-g2a-2025',
  'jt-g2b-2026',
  'jt-g3a-2024',
  'jt-g3b-2025',
  'jt-g4a-2025',
  'jt-g4b-2026',
  'jt-g5a-2026',
  'jt-g6a-2027',
  'mse-ket',
  'mse-pet',
  'zhongkao',
  'gaokao',
  'cet4',
  'cet6',
  'kew1200',
  'kew4500',
  'kew7200',
  'ket',
  // 知语主题词汇全系列免费
  'zhiyu-a1',
  'zhiyu-a2',
  'zhiyu-b1',
  'zhiyu-b2',
  'zhiyu-c1',
  'zhiyu-c2'
] as const

export function isFreeBookCode(code: string): boolean {
  return (FREE_BOOK_CODES as readonly string[]).includes(code)
}

const bookCache = new Map<string, BookData>()

export function loadBook(code: string): BookData | undefined {
  if (bookCache.has(code)) return bookCache.get(code)
  const book = loadBookJson(code) || fallbacks[code]
  if (book) bookCache.set(code, book)
  return book
}

/** 按需加载，避免启动时一次性把全部成品 JSON 塞进内存 */
export function getVocabularyBooks(): BookData[] {
  return VOCABULARY_BOOK_CODES.map(code => loadBook(code)).filter((b): b is BookData => !!b)
}

/** @deprecated 兼容旧引用；请优先用 getVocabularyBooks() / loadBook() */
export const vocabularyBooks: BookData[] = new Proxy([] as BookData[], {
  get(_target, prop, receiver) {
    const books = getVocabularyBooks()
    if (prop === 'length') return books.length
    if (prop === Symbol.iterator) return books[Symbol.iterator].bind(books)
    if (typeof prop === 'string' && /^\d+$/.test(prop)) return books[Number(prop)]
    const value = Reflect.get(books, prop, receiver)
    return typeof value === 'function' ? value.bind(books) : value
  }
})

export type { WordData, BookData } from './types'

export const zhongkaoBook: BookData = loadBook('zhongkao')!
export const gaokaoBook: BookData = loadBook('gaokao')!

export const getBookByCode = (code: string): BookData | undefined => loadBook(code)

export const getAllWords = (): Array<WordData & { bookCode: string }> =>
  getVocabularyBooks().flatMap(book =>
    book.words.map(word => ({ ...word, bookCode: book.code }))
  )
