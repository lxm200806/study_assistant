import { beforeEach, describe, expect, it, vi } from 'vitest'

const loadBook = vi.hoisted(() => vi.fn())

const prismaMock = vi.hoisted(() => ({
  book: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
  bookVocabulary: { count: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
  vocabulary: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    createMany: vi.fn()
  },
  $executeRaw: vi.fn(),
  $executeRawUnsafe: vi.fn()
}))

vi.mock('../data/vocabulary', async () => {
  const actual = await vi.importActual<typeof import('../data/vocabulary')>('../data/vocabulary')
  return { ...actual, loadBook }
})

vi.mock('../prisma/client', () => ({ default: prismaMock }))

import { syncBookByCode } from './book.service'

const WORDS = ['apple', 'banana', 'cat']

function existingRow(word: string) {
  return {
    id: `id-${word}`,
    word,
    senseKey: '',
    meaning: '已有',
    bookMeaning: '已有',
    exampleItems: [{ en: `${word} old.`, role: 'basic' }],
    exampleSentence: `${word} old.`,
    phonetic: null,
    englishMeaning: null,
    imageUrl: null,
    contentType: null,
    topic: null,
    tags: [] as string[],
    senseLabel: '',
    displayWord: '',
    wordClass: ''
  }
}

function vocabularyWriteCount() {
  return (
    prismaMock.vocabulary.create.mock.calls.length +
    prismaMock.vocabulary.update.mock.calls.length +
    prismaMock.vocabulary.createMany.mock.calls.length +
    prismaMock.$executeRaw.mock.calls.length +
    prismaMock.$executeRawUnsafe.mock.calls.length
  )
}

describe('syncBookByCode batch writes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    loadBook.mockReturnValue({
      code: 'tiny-book',
      name: 'Tiny',
      description: '',
      level: 'primary',
      targetWordCount: WORDS.length,
      words: WORDS.map(word => ({ word, meaning: word }))
    })
    const book = {
      id: 'book-1',
      code: 'tiny-book',
      name: 'Tiny',
      description: '',
      level: 'primary',
      wordCount: WORDS.length,
      isFree: false,
      contentHash: 'stale'
    }
    prismaMock.book.findUnique.mockImplementation(async ({ where }: { where: { code?: string } }) =>
      where.code === 'tiny-book' ? book : null
    )
    prismaMock.book.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) =>
      Object.assign(book, data)
    )
    prismaMock.bookVocabulary.count.mockResolvedValue(WORDS.length)
    prismaMock.bookVocabulary.upsert.mockResolvedValue({})
    prismaMock.bookVocabulary.deleteMany.mockResolvedValue({ count: 0 })
    prismaMock.bookVocabulary.createMany.mockResolvedValue({ count: WORDS.length })
    const rows = WORDS.map(existingRow)
    prismaMock.vocabulary.findUnique.mockImplementation(
      async ({ where }: { where: { word_senseKey?: { word: string } } }) =>
        rows.find(row => row.word === where.word_senseKey?.word) || null
    )
    prismaMock.vocabulary.findMany.mockResolvedValue(rows)
    prismaMock.vocabulary.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => data)
    prismaMock.vocabulary.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => data)
    prismaMock.vocabulary.createMany.mockResolvedValue({ count: 0 })
    prismaMock.$executeRaw.mockResolvedValue(0)
    prismaMock.$executeRawUnsafe.mockResolvedValue(0)
  })

  it('force-rewrites N existing words with fewer vocabulary writes than N', async () => {
    await syncBookByCode('tiny-book', { force: true })

    expect(vocabularyWriteCount()).toBeLessThan(WORDS.length)
  })

  it('skips a book whose content hash and word count are unchanged', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    await syncBookByCode('tiny-book', { force: true })
    const hashWrite = prismaMock.book.update.mock.calls.find(call => call[0].data.contentHash)
    const hash = hashWrite?.[0].data.contentHash as string
    prismaMock.book.findUnique.mockImplementation(async ({ where }: { where: { code?: string } }) =>
      where.code === 'tiny-book'
        ? {
            id: 'book-1',
            code: 'tiny-book',
            name: 'Tiny',
            description: '',
            level: 'primary',
            wordCount: WORDS.length,
            isFree: false,
            contentHash: hash
          }
        : null
    )
    vi.clearAllMocks()
    log.mockClear()
    prismaMock.bookVocabulary.count.mockResolvedValue(WORDS.length)

    await syncBookByCode('tiny-book')

    expect(log.mock.calls.some(call => String(call[0]).includes('Skip sync tiny-book'))).toBe(true)
    expect(vocabularyWriteCount()).toBe(0)
    log.mockRestore()
  })
})
