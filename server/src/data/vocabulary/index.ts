import fs from 'fs'
import type { BookData, WordData } from './types'
import { bookRuntimePath, classifyBookCode } from './book-layout'

function loadBookJson(code: string): BookData | null {
  // 数据库里可能有本地没有归类的词书，按「没有 JSON」处理，不能让书单接口整体报错。
  if (!classifyBookCode(code)) return null
  const file = bookRuntimePath(code)
  if (!fs.existsSync(file)) return null

  const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as BookData
  return {
    code: raw.code,
    name: raw.name,
    description: raw.description,
    level: raw.level,
    targetWordCount: raw.targetWordCount,
    ...(raw.type ? { type: raw.type } : {}),
    ...(raw.group ? { group: raw.group } : {}),
    ...(raw.wordCount != null ? { wordCount: raw.wordCount } : {}),
    ...(raw.source ? { source: raw.source } : {}),
    ...(raw.units ? { units: raw.units } : {}),
    ...(raw.testUnits ? { testUnits: raw.testUnits } : {}),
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

/** 注册顺序：人教 PEP 小学 → 人教 PEP 初中 → 人教 PEP 高中 → 人教精通小学 → 冀教版小学/初中/高中 → MSE → 中高考 → 四六级 → KEW */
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
  'jj-y1a',
  'jj-y1b',
  'jj-y2a',
  'jj-y2b',
  'jj-y3a',
  'jj-y3b',
  'jj-y4a',
  'jj-y4b',
  'jj-y5a',
  'jj-y5b',
  'jj-y6a',
  'jj-y6b',
  'jj-s3a',
  'jj-s3b',
  'jj-s4a',
  'jj-s4b',
  'jj-s5a',
  'jj-s5b',
  'jj-s6a',
  'jj-s6b',
  'jj-j7a',
  'jj-j7b',
  'jj-j8a',
  'jj-j8b',
  'jj-j9a',
  'jj-s-b1',
  'jj-s-b2',
  'jj-s-b3',
  'jj-s-x1',
  'jj-s-x2',
  'jj-s-x3',
  'jj-s-x4',
  'xsw-0',
  'xsw-1',
  'xsw-2',
  'xsw-3',
  'xsw-4',
  'xsw-5',
  'xsw-6',
  're-f',
  're-1',
  're-2',
  're-3',
  're-4',
  're-5',
  'od-f',
  'od-1',
  'od-2',
  'od-3',
  'od-4',
  'od-5',
  'od-6',
  'pu-0',
  'pu-1',
  'pu-2',
  'pu-3',
  'pu-4',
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
  'jj-y1a',
  'jj-y1b',
  'jj-y2a',
  'jj-y2b',
  'jj-y3a',
  'jj-y3b',
  'jj-y4a',
  'jj-y4b',
  'jj-y5a',
  'jj-y5b',
  'jj-y6a',
  'jj-y6b',
  'jj-s3a',
  'jj-s3b',
  'jj-s4a',
  'jj-s4b',
  'jj-s5a',
  'jj-s5b',
  'jj-s6a',
  'jj-s6b',
  'jj-j7a',
  'jj-j7b',
  'jj-j8a',
  'jj-j8b',
  'jj-j9a',
  'jj-s-b1',
  'jj-s-b2',
  'jj-s-b3',
  'jj-s-x1',
  'jj-s-x2',
  'jj-s-x3',
  'jj-s-x4',
  'xsw-0',
  'xsw-1',
  'xsw-2',
  'xsw-3',
  'xsw-4',
  'xsw-5',
  'xsw-6',
  're-f',
  're-1',
  're-2',
  're-3',
  're-4',
  're-5',
  'od-f',
  'od-1',
  'od-2',
  'od-3',
  'od-4',
  'od-5',
  'od-6',
  'pu-0',
  'pu-1',
  'pu-2',
  'pu-3',
  'pu-4',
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

export function clearBookCache() {
  bookCache.clear()
}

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
