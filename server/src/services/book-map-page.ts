import prisma from '../prisma/client'
import { todayKey } from '../utils/date-key'
import { countWordKinds } from '../utils/word-kind'
import { loadBook } from '../data/vocabulary'
import { loadDueInDays } from './word-score.service'

export const BOOK_MAP_PAGE_SIZE = 50

export type BookMapListFilter = 'all' | 'new' | 'learning' | 'mastered'

export interface BookMapListWord {
  wordId: string
  word: string
  display: string
  wordClass: string
  meaning: string
  phonetic: string | null
  score: number
  scorePracticed: boolean
  todayScore: number | null
  recognizeScore: number
  writeScore: number
  dueInDays?: number | null
  battery?: number | null
}

export function sliceBookMapPage(
  words: BookMapListWord[],
  opts: { filter: BookMapListFilter; q: string; page: number; pageSize?: number }
) {
  const pageSize = opts.pageSize ?? BOOK_MAP_PAGE_SIZE
  const q = opts.q.trim().toLowerCase()
  let learning = 0
  let mastered = 0
  let fresh = 0
  const matched: BookMapListWord[] = []

  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    const seen = word.scorePracticed || word.score > 0
    const bucket = !seen ? 'fresh' : word.score >= 80 ? 'mastered' : 'learning'
    if (bucket === 'learning') learning++
    else if (bucket === 'mastered') mastered++
    else fresh++
    if (opts.filter === 'new' && bucket !== 'fresh') continue
    if (opts.filter === 'learning' && bucket !== 'learning') continue
    if (opts.filter === 'mastered' && bucket !== 'mastered') continue
    if (q.length > 0) {
      const hay = `${word.word} ${word.meaning}`.toLowerCase()
      if (hay.indexOf(q) < 0) continue
    }
    matched.push(word)
  }

  const pageCount = Math.max(1, Math.ceil(matched.length / pageSize))
  const page = Math.min(Math.max(1, opts.page), pageCount)
  const start = (page - 1) * pageSize
  const total = learning + mastered + fresh
  return {
    words: matched.slice(start, start + pageSize),
    matchCount: matched.length,
    page,
    summary: {
      learning,
      mastered,
      unpracticed: fresh,
      unfamiliar: 0,
      practiced: learning + mastered,
      coverageRate: total === 0 ? 0 : Math.round(((learning + mastered) / total) * 100)
    }
  }
}

/** 本书词表：只读展示字段，响应里只带当前页。 */
export async function getBookMapPage(
  learnerId: string,
  bookCode: string,
  opts: { filter: BookMapListFilter; q: string; page: number }
) {
  const book = await prisma.book.findUnique({
    where: { code: bookCode },
    select: { id: true, code: true, name: true, wordCount: true }
  })
  if (!book) throw new Error('Book not found')

  const links = await prisma.bookVocabulary.findMany({
    where: { bookId: book.id },
    orderBy: { sortOrder: 'asc' },
    select: { wordId: true }
  })
  const wordIds = links.map(link => link.wordId)
  const scores = wordIds.length
    ? await prisma.wordScore.findMany({
      where: { learnerId, wordId: { in: wordIds } },
      select: {
        wordId: true,
        score: true,
        practiced: true,
        todayScore: true,
        todayDate: true,
        recognizeScore: true,
        writeScore: true
      }
    })
    : []
  const scoreById = new Map(scores.map(row => [row.wordId, row]))
  const today = todayKey()
  const words: BookMapListWord[] = links.map(link => {
    const score = scoreById.get(link.wordId)
    return {
      wordId: link.wordId,
      word: '',
      display: '',
      wordClass: '',
      meaning: '',
      phonetic: null,
      score: score?.score ?? 0,
      scorePracticed: score?.practiced ?? false,
      todayScore: score != null && score.todayDate === today ? score.todayScore : null,
      recognizeScore: score?.recognizeScore ?? 0,
      writeScore: score?.writeScore ?? 0
    }
  })
  const q = opts.q.trim()
  if (q.length > 0 && wordIds.length > 0) {
    const matched = await prisma.vocabulary.findMany({
      where: {
        id: { in: wordIds },
        OR: [
          { word: { contains: q, mode: 'insensitive' } },
          { meaning: { contains: q, mode: 'insensitive' } }
        ]
      },
      select: {
        id: true,
        word: true,
        displayWord: true,
        wordClass: true,
        meaning: true,
        phonetic: true
      }
    })
    const byId = new Map(matched.map(row => [row.id, row]))
    for (let i = 0; i < words.length; i++) {
      const row = byId.get(words[i].wordId)
      if (row == null) continue
      words[i].word = row.word
      words[i].display = row.displayWord || ''
      words[i].wordClass = row.wordClass || ''
      words[i].meaning = row.meaning
      words[i].phonetic = row.phonetic
    }
  }
  const page = sliceBookMapPage(words, opts)
  const bareIds = page.words.filter(item => item.word.length === 0).map(item => item.wordId)
  if (bareIds.length > 0) {
    const rows = await prisma.vocabulary.findMany({
      where: { id: { in: bareIds } },
      select: {
        id: true,
        word: true,
        displayWord: true,
        wordClass: true,
        meaning: true,
        phonetic: true
      }
    })
    const byId = new Map(rows.map(row => [row.id, row]))
    page.words = page.words.map(item => {
      const row = byId.get(item.wordId)
      if (row == null) return item
      return {
        ...item,
        word: row.word,
        display: row.displayWord || '',
        wordClass: row.wordClass || '',
        meaning: row.meaning,
        phonetic: row.phonetic
      }
    })
  }
  const due = await loadDueInDays(learnerId, page.words.map(item => item.wordId))
  page.words = page.words.map(item => ({
    ...item,
    dueInDays: due.get(item.wordId)?.all ?? null,
    battery: due.get(item.wordId)?.battery ?? null
  }))
  const meta = loadBook(book.code)
  const counts = meta
    ? countWordKinds(meta.words.map(item => item.word))
    : { singleWordCount: book.wordCount, phraseCount: 0 }
  return {
    book: {
      code: book.code,
      name: book.name,
      wordCount: book.wordCount,
      singleWordCount: counts.singleWordCount,
      phraseCount: counts.phraseCount
    },
    summary: page.summary,
    matchCount: page.matchCount,
    page: page.page,
    words: page.words
  }
}
