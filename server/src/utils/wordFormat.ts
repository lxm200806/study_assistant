import type { Vocabulary } from '../types'
import type { WordExample } from '../data/vocabulary/types'
import { lookupWordEnrichment } from '../data/vocabulary/enrichment'
import { normalizeTopic } from '../data/taxonomy'
import { entryKindOf } from './word-kind'

export type MeaningType = 'chinese' | 'english'

/** 简单词：有 emoji 配图；复杂词：用文字释义 */
export function isVisualWord(word: Pick<Vocabulary, 'image' | 'visual'>): boolean {
  if (word.visual !== undefined) return word.visual
  return !!word.image
}

export function getWordMeaning(
  word: Pick<Vocabulary, 'meaning' | 'englishMeaning'>,
  meaningType: MeaningType
): string {
  if (meaningType === 'english' && word.englishMeaning) {
    return word.englishMeaning
  }
  return word.meaning
}

export function pickRotatedItem<T>(items: T[], seed: string): T {
  let hash = 0
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0
  return items[Math.abs(hash) % items.length]
}

/** Import placeholders like "Students study the word X in this book." */
export function isPlaceholderExample(text: string, spelling = ''): boolean {
  const t = text.trim()
  if (!t) return true
  if (/^students study the word\b/i.test(t)) return true
  if (spelling && new RegExp(`^we use the word\\s+${escapeRegExp(spelling)}\\b`, 'i').test(t)) {
    return true
  }
  return false
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 解析并规整 Vocabulary / BookVocabulary 的 example_items JSON。 */
export function asWordExampleItems(raw: unknown): WordExample[] {
  if (!Array.isArray(raw)) return []
  const out: WordExample[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const en = typeof row.en === 'string' ? row.en.trim() : ''
    if (!en) continue
    const role = row.role === 'exam' || row.role === 'sense' ? row.role : 'basic'
    const zh = typeof row.zh === 'string' && row.zh.trim() ? row.zh.trim() : undefined
    out.push({ en, role, ...(zh ? { zh } : {}) })
  }
  return out
}

/** 比较两份例句 JSON 是否等价（只比较驱动展示的字段）。 */
export function wordExamplesEqual(left: unknown, right: unknown): boolean {
  const a = asWordExampleItems(left)
  const b = asWordExampleItems(right)
  if (a.length !== b.length) return false
  return a.every((item, index) =>
    item.en === b[index].en &&
    item.role === b[index].role &&
    (item.zh || '') === (b[index].zh || '')
  )
}

/** Prefer real sentences; keep placeholders only if nothing else exists. */
export function bookWordExamples(bv: {
  exampleItems?: unknown
  word: { word?: string; exampleSentence?: string | null; exampleItems?: unknown }
}): string[] {
  const spelling = bv.word.word || ''
  const fromItems = asWordExampleItems(bv.exampleItems ?? bv.word.exampleItems)
    .map(item => item.en.trim())
    .filter(Boolean)
  const fallback = bv.word.exampleSentence?.trim()
  const merged = [...fromItems]
  if (fallback && !merged.includes(fallback)) merged.push(fallback)
  const unique = [...new Set(merged)]
  const real = unique.filter(item => !isPlaceholderExample(item, spelling))
  return real.length ? real : unique
}

function cefrFromTags(tags?: string[]): string | undefined {
  const hit = (tags || []).find(t => t.startsWith('cefr:'))
  return hit ? hit.slice(5) : undefined
}

export function formatWordForClient(word: {
  id: string
  word: string
  meaning: string
  phonetic?: string | null
  phoneticUk?: string | null
  phoneticUs?: string | null
  englishMeaning?: string | null
  imageUrl?: string | null
  exampleSentence?: string | null
  example?: string
  examples?: string[]
  exampleItems?: unknown
  contentType?: string | null
  topic?: string | null
  topics?: string[]
  cefr?: string | null
  tags?: string[]
  senseKey?: string | null
  senseLabel?: string | null
  displayWord?: string | null
  wordClass?: string | null
}): Vocabulary {
  const image = word.imageUrl || undefined
  const parsedItems = asWordExampleItems(word.exampleItems)
  const exampleItems = parsedItems.length ? parsedItems : undefined
  const examples = word.examples?.length
    ? word.examples
    : exampleItems?.length
      ? exampleItems.map(e => e.en).filter(Boolean)
      : word.exampleSentence
        ? [word.exampleSentence]
        : undefined
  const topic = word.topic ? normalizeTopic(word.topic) : undefined
  const topics = (word.topics?.length ? word.topics : topic ? [topic] : undefined)?.map(normalizeTopic)
  return {
    id: word.id,
    word: word.word,
    kind: entryKindOf(word.word),
    meaning: word.meaning,
    phonetic: word.phonetic || '',
    phoneticUk: word.phoneticUk || undefined,
    phoneticUs: word.phoneticUs || undefined,
    englishMeaning: word.englishMeaning || undefined,
    image,
    visual: !!image,
    example: word.example || word.exampleSentence || examples?.[0] || undefined,
    examples,
    exampleItems,
    contentType: word.contentType || undefined,
    topic,
    topics,
    cefr: word.cefr || cefrFromTags(word.tags) || undefined,
    tags: word.tags || [],
    senseKey: word.senseKey || undefined,
    senseLabel: word.senseLabel || undefined,
    display: word.displayWord || undefined,
    wordClass: word.wordClass || undefined
  }
}

export function formatBookWord(
  bv: {
    meaning?: string | null
    exampleItems?: unknown
    word: {
      id: string
      word: string
      meaning: string
      bookMeaning?: string | null
      exampleItems?: unknown
      phonetic?: string | null
      englishMeaning?: string | null
      imageUrl?: string | null
      exampleSentence?: string | null
      contentType?: string | null
      topic?: string | null
      tags?: string[]
      senseKey?: string | null
      senseLabel?: string | null
      displayWord?: string | null
      wordClass?: string | null
      phoneticUk?: string | null
      phoneticUs?: string | null
    }
  },
  options?: { seed?: string; rotate?: boolean; exampleItems?: WordExample[]; topics?: string[]; cefr?: string }
) {
  const examples = bookWordExamples(bv)
  const example = options?.rotate && examples.length && options.seed
    ? pickRotatedItem(examples, options.seed)
    : examples[0]
  const storedItems = asWordExampleItems(bv.exampleItems ?? bv.word.exampleItems)
  const storedByEn = new Map(storedItems.map(item => [item.en, item]))
  const exampleItems =
    options?.exampleItems ||
    examples.map((en, index) => {
      const hit = storedByEn.get(en)
      return {
        en,
        role: hit?.role || ((index === 0 ? 'basic' : 'exam') as WordExample['role']),
        source: index === 0 ? 'book' : 'book',
        ...(hit?.zh ? { zh: hit.zh } : {})
      }
    })
  const formatted = formatWordForClient({
    ...bv.word,
    meaning: bv.meaning?.trim() || bv.word.bookMeaning?.trim() || bv.word.meaning,
    englishMeaning: bv.word.englishMeaning,
    example,
    examples,
    exampleItems,
    topics: options?.topics || (bv.word.topic ? [bv.word.topic] : undefined),
    cefr: options?.cefr
  })
  const enrichment = lookupWordEnrichment(bv.word.word)
  if (!enrichment) return formatted
  return {
    ...formatted,
    ...(enrichment.syllables ? { syllables: enrichment.syllables } : {}),
    ...(enrichment.pronunciation ? { pronunciation: enrichment.pronunciation } : {})
  }
}
