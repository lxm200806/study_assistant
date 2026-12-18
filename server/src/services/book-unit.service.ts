import prisma from '../prisma/client'
import { formatBookWord } from '../utils/wordFormat'
import { splitWordRef } from '../data/vocabulary/heteronyms'
import { getBookMetaByCode } from './book.service'

interface CurriculumUnit {
  id: string
  title: string
  theme?: string
  words: string[]
}

export interface BookUnitSummary {
  id: string
  title: string
  theme?: string
  wordCount: number
}

/** 单元顺序以 units/<code>.json 为权威；没有单元表时返回空列表，而不是编造单元。 */
function loadCurriculumUnits(code: string): CurriculumUnit[] {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { loadCurriculumBook } = require('../../scripts/vocabulary-import/curriculum') as {
      loadCurriculumBook: (bookCode: string) => { units?: CurriculumUnit[] }
    }
    return loadCurriculumBook(code).units || []
  } catch {
    return []
  }
}

function normalizeWord(word: string): string {
  return word.trim().toLowerCase().replace(/\s+/g, ' ')
}

function pairKey(word: string, senseKey: string): string {
  return `${word}#${senseKey}`
}

function normalizeUnitId(unitId: string): string {
  const raw = unitId.trim()
  if (!raw) return ''
  return raw.startsWith('u') ? raw : `u${raw}`
}

function findUnit(units: CurriculumUnit[], unitId: string): CurriculumUnit | undefined {
  const exact = units.find(unit => unit.id === unitId)
  if (exact) return exact
  const normalized = normalizeUnitId(unitId)
  return units.find(unit => normalizeUnitId(unit.id) === normalized)
}

export async function getBookUnits(code: string) {
  const book = await getBookMetaByCode(code)
  if (!book) throw new Error('Book not found')

  const units = loadCurriculumUnits(code)
  return {
    book,
    unitCount: units.length,
    units: units.map(unit => ({
      id: unit.id,
      title: unit.title,
      ...(unit.theme ? { theme: unit.theme } : {}),
      wordCount: unit.words.length
    }))
  }
}

export async function getBookUnit(code: string, unitId: string) {
  const book = await getBookMetaByCode(code)
  if (!book) throw new Error('Book not found')

  const unit = findUnit(loadCurriculumUnits(code), unitId)
  if (!unit) throw new Error('UNIT_NOT_FOUND')

  const unitRefs: Array<{ word: string; senseKey: string }> = []
  const seenRefs = new Set<string>()
  for (const raw of unit.words || []) {
    const ref = splitWordRef(String(raw))
    const word = normalizeWord(ref.word)
    if (!word) continue
    const key = `${word}#${ref.senseKey}`
    if (seenRefs.has(key)) continue
    seenRefs.add(key)
    unitRefs.push({ word, senseKey: ref.senseKey })
  }
  const baseWords = [...new Set(unitRefs.map(ref => ref.word))]
  const rows = baseWords.length
    ? await prisma.bookVocabulary.findMany({
        where: {
          bookId: book.id,
          word: { word: { in: baseWords, mode: 'insensitive' } }
        },
        include: { word: true }
      })
    : []
  const byRefKey = new Map(
    rows.map(row => [pairKey(normalizeWord(row.word.word), row.word.senseKey || ''), row])
  )
  const words = unitRefs
    .map(ref => byRefKey.get(pairKey(ref.word, ref.senseKey)) || (ref.senseKey ? byRefKey.get(pairKey(ref.word, '')) : undefined))
    .filter((row): row is (typeof rows)[number] => !!row)
    .map(row => formatBookWord(row))

  return {
    book,
    unit: {
      id: unit.id,
      title: unit.title,
      ...(unit.theme ? { theme: unit.theme } : {}),
      wordCount: words.length
    },
    words
  }
}
