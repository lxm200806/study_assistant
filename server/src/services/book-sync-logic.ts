import { createHash } from 'crypto'
import type { Prisma } from '@prisma/client'
import type { BookWordEntry } from '../data/vocabulary/book-entries'
import { isWeakTopic, normalizeTopic } from '../data/taxonomy'
import { resolveWordTaxonomy } from '../data/taxonomy/word-tags'
import { resolveSense } from '../data/vocabulary/senses'
import { isPlaceholderExample, wordExamplesEqual } from '../utils/wordFormat'

/** 历史词书编码 → 现行编码（同步启动时按此迁移/合并旧书）。 */
export const BOOK_CODE_RENAMES: Record<string, string> = {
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

export type ExistingWord = {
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

/** 全局词行主题：强主题不被弱主题覆盖，避免多书同步互相冲掉。 */
export function preferTopic(existing: string | null | undefined, next: string | null | undefined): string {
  const a = normalizeTopic(existing)
  const b = normalizeTopic(next)
  if (isWeakTopic(a) && !isWeakTopic(b)) return b
  if (!isWeakTopic(a)) return a
  return b
}

export function preferExample(
  spelling: string,
  existing: string | null | undefined,
  candidates: string[]
): string {
  const real = candidates.map(s => s.trim()).filter(s => s && !isPlaceholderExample(s, spelling))
  if (real[0]) return real[0]
  if (existing && !isPlaceholderExample(existing, spelling)) return existing
  return candidates.find(Boolean) || existing || ''
}

export function pairKey(word: string, senseKey: string) {
  return `${word}\0${senseKey}`
}

/** 词书内容指纹：忽略由拼写推导出的 kind 标记，只反映名称/描述/级别与词条内容。 */
export function bookContentHash(
  bookData: { name: string; description?: string; level: string },
  entries: BookWordEntry[]
): string {
  const hashEntries = entries.map(entry => ({ ...entry, kind: undefined }))
  return createHash('sha256')
    .update(
      JSON.stringify({
        name: bookData.name,
        description: bookData.description || '',
        level: bookData.level,
        entries: hashEntries
      })
    )
    .digest('hex')
}

/** 由词书词条 + 已有词行算出词行写入数据与词书级释义/例句覆盖。 */
export function buildWordWrite(entry: BookWordEntry, word?: ExistingWord) {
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
