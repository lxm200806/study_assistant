import prisma from '../prisma/client'
import {
  parseListDocument,
  partitionKnownSpellings,
  type ListEntry,
  type RejectedToken
} from './typing-logic'

async function fillOwnedLexical(
  word: {
    id: string
    meaning: string
    phonetic: string | null
    phoneticUk: string | null
    phoneticUs: string | null
    synonyms: string
    roots: string
    etymology: string
    phrases: string
    ownerLearnerId: string | null
  },
  entry: ListEntry
) {
  if (word.ownerLearnerId !== null && word.ownerLearnerId !== undefined) {
    const data: {
      meaning?: string
      phonetic?: string
      phoneticUk?: string
      phoneticUs?: string
      synonyms?: string
      roots?: string
      etymology?: string
      phrases?: string
    } = {}
    if (!word.meaning && entry.gloss) data.meaning = entry.gloss
    if (!word.phoneticUk && entry.phoneticUk) data.phoneticUk = entry.phoneticUk
    if (!word.phoneticUs && entry.phoneticUs) data.phoneticUs = entry.phoneticUs
    if (!word.synonyms && entry.synonyms) data.synonyms = entry.synonyms
    if (!word.roots && entry.roots) data.roots = entry.roots
    if (!word.etymology && entry.etymology) data.etymology = entry.etymology
    if (!word.phrases && entry.phrases) data.phrases = entry.phrases
    if (Object.keys(data).length === 0) return
    if (word.ownerLearnerId) {
      await prisma.vocabulary.update({ where: { id: word.id }, data })
    }
  }
}

async function resolveListEntries(learnerId: string, entries: ListEntry[]) {
  const spellings = entries.map(entry => entry.spelling)
  const found = spellings.length
    ? await prisma.vocabulary.findMany({
        where: { word: { in: spellings } }
      })
    : []
  const knownIds = new Map(found.map(word => [word.word.toLowerCase(), word.id]))
  const knownById = new Map(found.map(word => [word.id, word]))
  const { linked, unknown } = partitionKnownSpellings(entries, knownIds)
  const rejected: RejectedToken[] = []
  const wordIds = new Map<string, string>()

  for (const entry of linked) {
    wordIds.set(entry.spelling, entry.wordId)
    const word = knownById.get(entry.wordId)
    if (word?.ownerLearnerId === learnerId) await fillOwnedLexical(word, entry)
  }

  // 用户自建新词已移除：词单只能使用词书/词典里已有的词。
  for (const entry of unknown) {
    rejected.push({ token: entry.spelling, reason: 'not_in_book' })
  }

  const items = entries.flatMap(entry => {
    const wordId = wordIds.get(entry.spelling)
    return wordId ? [{ ...entry, wordId }] : []
  })
  return { items, linked: linked.length, created: [] as string[], rejected }
}

export async function ensureListItems(learnerId: string, listId: string, source: string) {
  const existing = await prisma.practiceListItem.findMany({
    where: { listId },
    include: { word: true },
    orderBy: { position: 'asc' }
  })
  if (existing.length) return { items: existing, rejected: [] as RejectedToken[] }
  const parsed = parseListDocument(source)
  const resolved = await resolveListEntries(learnerId, parsed.entries)
  if (resolved.items.length) {
    await prisma.practiceListItem.createMany({
      skipDuplicates: true,
      data: resolved.items.map((item, position) => ({
        listId,
        position,
        spelling: item.spelling,
        gloss: item.gloss,
        wordId: item.wordId,
        synonyms: item.synonyms,
        roots: item.roots,
        etymology: item.etymology,
        phrases: item.phrases,
        phoneticUk: item.phoneticUk,
        phoneticUs: item.phoneticUs
      }))
    })
  }
  const items = await prisma.practiceListItem.findMany({
    where: { listId },
    include: { word: true },
    orderBy: { position: 'asc' }
  })
  return { items, rejected: [...parsed.rejected, ...resolved.rejected] }
}

