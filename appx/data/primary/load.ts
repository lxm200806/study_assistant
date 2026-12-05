import catalog from './catalog.json'
import book_pep_g3a_2024 from './pep-g3a-2024.json'
import book_pep_g3b_2025 from './pep-g3b-2025.json'
import book_pep_g4a_2025 from './pep-g4a-2025.json'
import book_pep_g4b_2026 from './pep-g4b-2026.json'
import book_pep_g5a_2026 from './pep-g5a-2026.json'
import book_pep_g4b_legacy from './pep-g4b-legacy.json'
import book_pep_g5a_legacy from './pep-g5a-legacy.json'
import book_pep_g5b_legacy from './pep-g5b-legacy.json'
import book_pep_g6a_legacy from './pep-g6a-legacy.json'
import book_pep_g6b_legacy from './pep-g6b-legacy.json'
import book_jt_g3a_2024 from './jt-g3a-2024.json'
import book_jt_g3b_2025 from './jt-g3b-2025.json'
import book_jt_g4a_2025 from './jt-g4a-2025.json'
import book_jt_g4b from './jt-g4b.json'
import book_jt_g5a from './jt-g5a.json'
import book_jt_g5b from './jt-g5b.json'
import book_jt_g6a from './jt-g6a.json'
import book_jt_g6b from './jt-g6b.json'

export interface PepPassage {
  key: string
  title: string
  source: string
  body: string
  translation: string
  kind?: string
  ready?: boolean
}

export interface PepUnit {
  id: string
  title: string
  theme: string
  words: Array<{ word: string; phonetic: string; meaning: string }>
  authoredPassages: PepPassage[]
  textbookPassages: PepPassage[]
  passages: PepPassage[]
}

export interface PepBook {
  code: string
  name: string
  level: string
  shortLabel?: string
  year?: number
  edition?: string
  editionLabel?: string
  series?: string
  seriesLabel?: string
  grade?: string
  term?: string
  units: PepUnit[]
}

export interface PepCatalogBook {
  code: string
  name: string
  level: string
  shortLabel: string
  series: string
  seriesLabel: string
  grade: string
  term: string
  year: number
  edition: string
  editionLabel: string
  wordCount: number
  unitCount: number
}

const BOOKS: Record<string, PepBook> = {
  'pep-g3a-2024': book_pep_g3a_2024 as unknown as PepBook,
  'pep-g3b-2025': book_pep_g3b_2025 as unknown as PepBook,
  'pep-g4a-2025': book_pep_g4a_2025 as unknown as PepBook,
  'pep-g4b-2026': book_pep_g4b_2026 as unknown as PepBook,
  'pep-g5a-2026': book_pep_g5a_2026 as unknown as PepBook,
  'pep-g4b-legacy': book_pep_g4b_legacy as unknown as PepBook,
  'pep-g5a-legacy': book_pep_g5a_legacy as unknown as PepBook,
  'pep-g5b-legacy': book_pep_g5b_legacy as unknown as PepBook,
  'pep-g6a-legacy': book_pep_g6a_legacy as unknown as PepBook,
  'pep-g6b-legacy': book_pep_g6b_legacy as unknown as PepBook,
  'jt-g3a-2024': book_jt_g3a_2024 as unknown as PepBook,
  'jt-g3b-2025': book_jt_g3b_2025 as unknown as PepBook,
  'jt-g4a-2025': book_jt_g4a_2025 as unknown as PepBook,
  'jt-g4b': book_jt_g4b as unknown as PepBook,
  'jt-g5a': book_jt_g5a as unknown as PepBook,
  'jt-g5b': book_jt_g5b as unknown as PepBook,
  'jt-g6a': book_jt_g6a as unknown as PepBook,
  'jt-g6b': book_jt_g6b as unknown as PepBook,
}

const CATALOG = catalog as unknown as { books: PepCatalogBook[] }

export function listPepBooks(): PepCatalogBook[] {
  return CATALOG.books
}

export function loadPepBook(code: string): PepBook | null {
  return BOOKS[code] ?? null
}

export function loadPepUnit(code: string, unitId: string): PepUnit | null {
  const book = loadPepBook(code)
  if (book == null) return null
  for (let i = 0; i < book.units.length; i++) {
    if (book.units[i].id === unitId) return book.units[i]
  }
  return null
}
