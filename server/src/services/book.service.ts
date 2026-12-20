import prisma from '../prisma/client'
import { Prisma } from '@prisma/client'
import { createHash } from 'crypto'
import { VOCABULARY_BOOK_CODES, isFreeBookCode, loadBook } from '../data/vocabulary'
import { collectBookWordEntries, type BookWordEntry } from '../data/vocabulary/book-entries'
import { lookupHeteronymSense } from '../data/vocabulary/heteronyms'
import { resolveSense } from '../data/vocabulary/senses'
import { isWeakTopic, normalizeTopic } from '../data/taxonomy'
import { resolveWordTaxonomy } from '../data/taxonomy/word-tags'
import { formatBookWord, isPlaceholderExample, wordExamplesEqual } from '../utils/wordFormat'
import { countWordKinds } from '../utils/word-kind'
import { TtlCache } from '../utils/ttl-cache'
import { bookContentId, vocabularyContentId } from '../utils/content-id'

/** 全局词行主题：强主题不被弱主题覆盖，避免多书同步互相冲掉。 */
function preferTopic(existing: string | null | undefined, next: string | null | undefined): string {
  const a = normalizeTopic(existing)
  const b = normalizeTopic(next)
  if (isWeakTopic(a) && !isWeakTopic(b)) return b
  if (!isWeakTopic(a)) return a
  return b
}

function preferExample(
  spelling: string,
  existing: string | null | undefined,
  candidates: string[]
): string {
  const real = candidates.map(s => s.trim()).filter(s => s && !isPlaceholderExample(s, spelling))
  if (real[0]) return real[0]
  if (existing && !isPlaceholderExample(existing, spelling)) return existing
  return candidates.find(Boolean) || existing || ''
}

const BOOK_CODE_RENAMES: Record<string, string> = {
  kew1: 'kew1200',
  kew2: 'kew1200',
  kew3: 'kew1200',
  'kew1200-1': 'kew1200',
  'kew1200-2': 'kew1200',
  'kew1200-3': 'kew1200',
  'kew4500-1': 'kew4500',
  'kew4500-2': 'kew4500',
  'kew4500-3': 'kew4500',
  'kew4500-4': 'kew4500',
  'kew7200-1': 'kew7200',
  'kew7200-2': 'kew7200',
  'kew7200-3': 'kew7200',
  ket: 'mse-ket',
  pet: 'mse-pet'
}

async function absorbBookInto(fromId: string, toId: string, fromCode: string, toCode: string) {
  const oldProgress = await prisma.bookStudyProgress.findMany({ where: { bookId: fromId } })
  for (const row of oldProgress) {
    const existing = await prisma.bookStudyProgress.findUnique({
      where: { learnerId_bookId: { learnerId: row.learnerId, bookId: toId } }
    })
    if (existing) {
      const merged = [...new Set([...existing.practicedWordIds, ...row.practicedWordIds])]
      await prisma.bookStudyProgress.update({
        where: {
          learnerId_bookId: { learnerId: existing.learnerId, bookId: existing.bookId }
        },
        data: {
          practicedWordIds: merged,
          cycleStartedAt:
            existing.cycleStartedAt < row.cycleStartedAt ? existing.cycleStartedAt : row.cycleStartedAt
        }
      })
      await prisma.bookStudyProgress.delete({
        where: { learnerId_bookId: { learnerId: row.learnerId, bookId: row.bookId } }
      })
    } else {
      await prisma.bookStudyProgress.update({
        where: { learnerId_bookId: { learnerId: row.learnerId, bookId: row.bookId } },
        data: { bookId: toId }
      })
    }
  }

  const oldUnlocks = await prisma.userBookUnlock.findMany({ where: { bookId: fromId } })
  for (const row of oldUnlocks) {
    const existing = await prisma.userBookUnlock.findUnique({
      where: { userId_bookId: { userId: row.userId, bookId: toId } }
    })
    if (existing) {
      await prisma.userBookUnlock.delete({ where: { id: row.id } })
    } else {
      await prisma.userBookUnlock.update({
        where: { id: row.id },
        data: { bookId: toId }
      })
    }
  }

  await prisma.bookVocabulary.deleteMany({ where: { bookId: fromId } })
  await prisma.book.delete({ where: { id: fromId } })
  console.log(`Merged book ${fromCode} → ${toCode}`)
}

async function migrateLegacyBookCodes() {
  for (const [from, to] of Object.entries(BOOK_CODE_RENAMES)) {
    const oldBook = await prisma.book.findUnique({ where: { code: from } })
    if (!oldBook) continue
    const taken = await prisma.book.findUnique({ where: { code: to } })
    if (taken) {
      await absorbBookInto(oldBook.id, taken.id, from, to)
      continue
    }
    await prisma.book.update({ where: { id: oldBook.id }, data: { code: to } })
    console.log(`Renamed book code ${from} → ${to}`)
  }
}

type ExistingWord = {
  id: string
  word: string
  senseKey: string
  meaning: string
  bookMeaning: string
  exampleItems: Prisma.JsonValue
  exampleSentence: string | null
  phonetic: string | null
  phoneticUk: string | null
  phoneticUs: string | null
  englishMeaning: string | null
  imageUrl: string | null
  contentType: string | null
  topic: string | null
  tags: string[]
  senseLabel: string
  displayWord: string
  wordClass: string
}

function pairKey(word: string, senseKey: string) {
  return `${word}\0${senseKey}`
}

function buildWordWrite(entry: BookWordEntry, word?: ExistingWord) {
  const sense = entry.senseKey
    ? {
        meaning: entry.meaning || '',
        englishMeaning: entry.englishMeaning || '',
        phonetic: entry.phonetic || '',
        exampleSentence: entry.examples[0] || '',
        examExample: entry.examples[1] || '',
        topic: entry.topic,
        contentType: entry.contentType
      }
    : resolveSense(entry.word, entry)
  const taxonomy = resolveWordTaxonomy(entry.word, {
    contentType: entry.contentType,
    topic: entry.topic,
    tags: entry.tags
  })
  const bookExamples = entry.examples.filter(ex => ex && !isPlaceholderExample(ex, entry.word))
  const senseExamples = [sense.exampleSentence, sense.examExample].filter(
    (ex): ex is string => !!ex && !isPlaceholderExample(ex, entry.word)
  )
  const examplesForBook = bookExamples.length
    ? bookExamples
    : senseExamples.length
      ? senseExamples
      : entry.examples.slice(0, 1)
  const itemByEn = new Map(entry.exampleItems.map(item => [item.en, item]))
  const exampleItemsForBook = examplesForBook.map((en, index) => {
    const hit = itemByEn.get(en)
    return hit
      ? { en, role: hit.role, ...(hit.zh ? { zh: hit.zh } : {}) }
      : { en, role: index === 0 ? 'basic' : 'exam' }
  })
  const bookMeaning = sense.meaning || entry.meaning
  const canonicalBookMeaning = word?.bookMeaning?.trim() ? word.bookMeaning : bookMeaning
  const existingExampleItems = word?.exampleItems
  const canonicalExampleItems =
    Array.isArray(existingExampleItems) && existingExampleItems.length > 0
      ? existingExampleItems
      : exampleItemsForBook
  const wordFields = {
    meaning: sense.meaning || entry.meaning,
    bookMeaning: canonicalBookMeaning,
    exampleItems: canonicalExampleItems as Prisma.InputJsonValue,
    phonetic: sense.phonetic || entry.phonetic,
    phoneticUk: entry.phoneticUk || word?.phoneticUk || null,
    phoneticUs: entry.phoneticUs || word?.phoneticUs || null,
    englishMeaning: sense.englishMeaning || entry.englishMeaning,
    exampleSentence: preferExample(entry.word, word?.exampleSentence, [
      sense.exampleSentence || '',
      ...examplesForBook
    ]),
    imageUrl: entry.emoji || word?.imageUrl || null,
    contentType: taxonomy.contentType || sense.contentType || word?.contentType || null,
    topic: preferTopic(word?.topic, taxonomy.topic || sense.topic),
    tags: [...new Set([...(word?.tags || []), ...(taxonomy.tags || []), ...entry.tags])],
    senseKey: entry.senseKey || '',
    senseLabel: entry.senseLabel || '',
    displayWord: entry.display || '',
    wordClass: entry.wordClass || ''
  }
  const meaningOverride = bookMeaning && bookMeaning !== canonicalBookMeaning ? bookMeaning : null
  const exampleOverride = wordExamplesEqual(exampleItemsForBook, canonicalExampleItems)
    ? null
    : exampleItemsForBook
  return { wordFields, meaningOverride, exampleOverride }
}

async function loadWordsByPair(entries: BookWordEntry[]) {
  const spellings = [...new Set(entries.map(entry => entry.word))]
  const rows = spellings.length
    ? await prisma.vocabulary.findMany({ where: { word: { in: spellings } } })
    : []
  const byPair = new Map(rows.map(row => [pairKey(row.word, row.senseKey || ''), row as ExistingWord]))

  const missingDefaults = entries.filter(entry => !entry.senseKey && !byPair.has(pairKey(entry.word, '')))
  if (!missingDefaults.length) return byPair

  const legacyRows = await prisma.vocabulary.findMany({
    where: { id: { in: missingDefaults.map(entry => vocabularyContentId(entry.word)) } }
  })
  for (const row of legacyRows) {
    const spelling = row.word.trim().toLowerCase()
    if (spelling !== row.word || !missingDefaults.some(entry => entry.word === spelling)) continue
    if (!row.senseKey || lookupHeteronymSense(row.word, row.senseKey)) continue
    byPair.set(pairKey(spelling, ''), { ...(row as ExistingWord), senseKey: '' })
  }
  return byPair
}

async function replaceBookWords(bookId: string, code: string, entries: BookWordEntry[]) {
  const byPair = await loadWordsByPair(entries)
  const creates: Prisma.VocabularyCreateManyInput[] = []
  const updates: Array<Prisma.VocabularyCreateManyInput & { id: string }> = []
  const links: Prisma.BookVocabularyCreateManyInput[] = []

  entries.forEach((entry, index) => {
    const current = byPair.get(pairKey(entry.word, entry.senseKey || ''))
    const { wordFields, meaningOverride, exampleOverride } = buildWordWrite(entry, current)
    const id = current?.id || vocabularyContentId(entry.word, entry.senseKey)
    const row = { id, word: entry.word, ...wordFields }
    if (current) updates.push(row)
    else creates.push(row)
    links.push({
      bookId,
      wordId: id,
      sortOrder: index,
      meaning: meaningOverride,
      exampleItems: exampleOverride ? (exampleOverride as Prisma.InputJsonValue) : Prisma.DbNull
    })
    if ((index + 1) % 500 === 0) console.log(`  … ${code} ${index + 1}/${entries.length}`)
  })

  if (creates.length) await prisma.vocabulary.createMany({ data: creates })
  if (updates.length) {
    const payload = JSON.stringify(
      updates.map(row => ({
        id: row.id,
        meaning: row.meaning,
        book_meaning: row.bookMeaning,
        phonetic: row.phonetic,
        phonetic_uk: row.phoneticUk,
        phonetic_us: row.phoneticUs,
        image_url: row.imageUrl,
        example_sentence: row.exampleSentence,
        example_items: row.exampleItems ?? null,
        english_meaning: row.englishMeaning,
        content_type: row.contentType,
        topic: row.topic,
        tags: row.tags,
        sense_key: row.senseKey,
        sense_label: row.senseLabel,
        display_word: row.displayWord,
        word_class: row.wordClass
      }))
    )
    await prisma.$executeRawUnsafe(
      `UPDATE "zy_cf_vocabulary" AS v SET
         meaning = x.meaning,
         book_meaning = x.book_meaning,
         phonetic = x.phonetic,
         phonetic_uk = x.phonetic_uk,
         phonetic_us = x.phonetic_us,
         image_url = x.image_url,
         example_sentence = x.example_sentence,
         example_items = x.example_items,
         english_meaning = x.english_meaning,
         content_type = x.content_type,
         topic = x.topic,
         tags = ARRAY(SELECT jsonb_array_elements_text(x.tags)),
         sense_key = x.sense_key,
         sense_label = x.sense_label,
         display_word = x.display_word,
         word_class = x.word_class
       FROM jsonb_to_recordset($1::jsonb) AS x(
         id text,
         meaning text,
         book_meaning text,
         phonetic text,
         phonetic_uk text,
         phonetic_us text,
         image_url text,
         example_sentence text,
         example_items jsonb,
         english_meaning text,
         content_type text,
         topic text,
         tags jsonb,
         sense_key text,
         sense_label text,
         display_word text,
         word_class text
       )
       WHERE v.id = x.id`,
      payload
    )
  }

  await prisma.bookVocabulary.deleteMany({ where: { bookId } })
  if (links.length) await prisma.bookVocabulary.createMany({ data: links })
}

export async function syncBookByCode(code: string, opts?: { force?: boolean }) {
  const bookData = loadBook(code)
  if (!bookData) {
    console.warn(`Skip sync: book JSON not found for ${code}`)
    return
  }

  const entries = collectBookWordEntries(bookData.words)
  // kind 是由拼写推导出的展示标记，不进入内容指纹，避免只为补标记触发全书重写。
  const hashEntries = entries.map(entry => ({ ...entry, kind: undefined }))
  const contentHash = createHash('sha256')
    .update(
      JSON.stringify({
        name: bookData.name,
        description: bookData.description || '',
        level: bookData.level,
        entries: hashEntries
      })
    )
    .digest('hex')
  let book = await prisma.book.findUnique({ where: { code: bookData.code } })

  // 内容指纹一致才跳过全量重写，避免每次启动卡死 API
  if (book && !opts?.force) {
    const linked = await prisma.bookVocabulary.count({ where: { bookId: book.id } })
    const countsMatch = book.wordCount === entries.length && linked === entries.length
    if (countsMatch && book.contentHash === contentHash) {
      const shouldBeFree = isFreeBookCode(bookData.code)
      if (book.isFree !== shouldBeFree) {
        await prisma.book.update({ where: { id: book.id }, data: { isFree: shouldBeFree } })
        console.log(`Updated book access ${bookData.code}: ${shouldBeFree ? 'free' : 'paid'}`)
      }
      console.log(`Skip sync ${bookData.code}: unchanged (${entries.length} words)`)
      return
    }
    if (countsMatch && !book.contentHash) {
      // 历史数据没有指纹：补写一次，后续按内容变化决定是否重写
      await prisma.book.update({
        where: { id: book.id },
        data: {
          name: bookData.name,
          description: bookData.description,
          level: bookData.level,
          isFree: isFreeBookCode(bookData.code) ? true : book.isFree,
          contentHash
        }
      })
      console.log(`Adopt sync fingerprint ${bookData.code}: ${entries.length} words`)
      return
    }
  }

  if (!book) {
    console.log(`Creating book: ${bookData.name}`)
    book = await prisma.book.create({
      data: {
        id: bookContentId(bookData.code),
        name: bookData.name,
        code: bookData.code,
        description: bookData.description,
        level: bookData.level,
        wordCount: entries.length,
        isFree: isFreeBookCode(bookData.code)
      }
    })
  } else {
    await prisma.book.update({
      where: { id: book.id },
      data: {
        name: bookData.name,
        description: bookData.description,
        level: bookData.level,
        wordCount: entries.length,
        isFree: isFreeBookCode(bookData.code) ? true : book.isFree
      }
    })
  }

  await replaceBookWords(book.id, bookData.code, entries)

  await prisma.book.update({ where: { id: book.id }, data: { contentHash } })
  console.log(`Book ${bookData.name} synced with ${entries.length} words`)
}

interface BookListRow {
  id: string
  name: string
  code: string
  description: string | null
  level: string
  /** 总条目数（单词 + 短语）；学习与进度分母沿用这个总数。 */
  wordCount: number
  singleWordCount: number
  phraseCount: number
  isFree: boolean
  createdAt: Date
}

function bookKindCounts(code: string, fallbackTotal: number): { singleWordCount: number; phraseCount: number } {
  const meta = loadBook(code)
  if (!meta) return { singleWordCount: fallbackTotal, phraseCount: 0 }
  return countWordKinds(meta.words.map(item => item.word))
}

type BooksResult = BookListRow[]
const booksCache = new TtlCache<string, BooksResult>(60_000)

export function clearBooksCache(): void {
  booksCache.clear()
}

export async function initBooks(onlyCodes?: string[], opts?: { force?: boolean }) {
  try {
    await migrateLegacyBookCodes()
  } catch (error) {
    console.error('Error migrating legacy book codes:', error)
  }

  const codes = onlyCodes?.length ? onlyCodes : [...VOCABULARY_BOOK_CODES]
  const failures: Array<{ code: string; error: unknown }> = []

  for (const code of codes) {
    try {
      await syncBookByCode(code, opts)
    } catch (error) {
      failures.push({ code, error })
      console.error(`Error syncing book ${code}:`, error)
    }
  }

  if (failures.length > 0) {
    console.error(
      `Book sync finished with ${failures.length} failure(s): ${failures.map(item => item.code).join(', ')}`
    )
  }

  clearBooksCache()
  return { total: codes.length, synced: codes.length - failures.length, failures }
}

export async function getBooks(): Promise<BooksResult> {
  const cached = booksCache.get('all')
  if (cached) return cached

  const books = await prisma.book.findMany({
    select: {
      id: true,
      name: true,
      code: true,
      description: true,
      level: true,
      wordCount: true,
      isFree: true,
      createdAt: true
    },
    orderBy: { createdAt: 'asc' }
  })

  const result = books.map(book => {
    const meta = loadBook(book.code)
    const counts = meta
      ? countWordKinds(meta.words.map(item => item.word))
      : { singleWordCount: book.wordCount, phraseCount: 0 }
    return {
      ...book,
      name: meta?.name || book.name,
      wordCount: book.wordCount,
      singleWordCount: counts.singleWordCount,
      phraseCount: counts.phraseCount,
      description: meta?.description || book.description
    }
  })
  booksCache.set('all', result)
  return result
}

export async function getBookMetaByCode(code: string) {
  const book = await prisma.book.findUnique({
    where: { code },
    select: {
      id: true,
      code: true,
      name: true,
      description: true,
      level: true,
      wordCount: true,
      isFree: true
    }
  })
  if (!book) return null
  return {
    ...book,
    ...bookKindCounts(book.code, book.wordCount)
  }
}

export async function getBookByCode(code: string) {
  return prisma.book.findUnique({
    where: { code },
    include: {
      vocabulary: {
        include: {
          word: true
        },
        orderBy: { sortOrder: 'asc' }
      }
    }
  })
}

export async function getRandomWordsFromBook(bookCode: string, count: number = 10) {
  const book = await getBookByCode(bookCode)

  if (!book) {
    throw new Error('Book not found')
  }

  const shuffled = [...book.vocabulary].sort(() => Math.random() - 0.5)
  return shuffled.slice(0, count).map(bv => formatBookWord(bv))
}
