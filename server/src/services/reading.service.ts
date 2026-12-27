import { loadVstPool, VST_EXAM_LISTS } from '../data/vocabulary/vst-pool'
import prisma from '../prisma/client'
import { hasPermission } from '../entitlements/entitlement.service'
import { PERMISSIONS } from '../entitlements/permissions'
import { buildFsrsFieldsFromStat } from './review-engine.service'
import { answerInputs, fitVocabulary, type VstAnswerRecord } from './vst-logic'
import { countWords, coverageOf, readingLevel, tokenize, type ReadingWord } from './reading-logic'

const UNKNOWN_BELOW = 0.5
const UNKNOWN_LIMIT = 50
/** 题库之外的词大多生僻。 */
const OUT_OF_POOL = 0.05

/** 练过或标记过的词以记录为准（按拼写合并各项技能）。 */
async function practicedKnowledge(learnerId: string): Promise<Map<string, number>> {
  const select = {
    practiceCount: true,
    reps: true,
    stability: true,
    difficulty: true,
    lapses: true,
    fsrsState: true,
    lastReview: true,
    lastPractice: true,
    recentLapse: true,
    word: { select: { word: true } }
  } as const
  const [stats, typing, marks] = await Promise.all([
    prisma.vocabularyStat.findMany({ where: { learnerId, practiceCount: { gt: 0 }, type: { not: 'vst' } }, select }),
    prisma.typingModeStat.findMany({ where: { learnerId, practiceCount: { gt: 0 } }, select }),
    prisma.learnerWordMark.findMany({
      where: { learnerId, OR: [{ skipMastered: true }, { inWrongBook: true }] },
      select: { skipMastered: true, inWrongBook: true, word: { select: { word: true } } }
    })
  ])
  const known = new Map<string, number>()
  for (const stat of [...stats, ...typing]) {
    const lapsed = stat.recentLapse || stat.fsrsState === 'Relearning'
    const value = lapsed ? 0.3 : buildFsrsFieldsFromStat(stat).retrievability
    known.set(stat.word.word, Math.max(value, known.get(stat.word.word) ?? 0))
  }
  for (const mark of marks) known.set(mark.word.word, mark.skipMastered ? 1 : 0.2)
  return known
}

/** 没练过的词按最近一次词汇量测评的掌握曲线推算；没做过测评返回 null。 */
async function testCurve(learnerId: string) {
  const session = await prisma.vstSession.findFirst({
    where: { learnerId, status: 'completed' },
    orderBy: { finishedAt: 'desc' },
    select: { answers: true, score: true, finishedAt: true }
  })
  if (!session || !Array.isArray(session.answers)) return null
  const pool = loadVstPool()
  const answers = answerInputs(pool.positions, session.answers as unknown as VstAnswerRecord[])
  if (!answers.length) return null
  return { fit: fitVocabulary(pool.words.length, answers), score: session.score, testedAt: session.finishedAt }
}

async function describeWords(words: ReadingWord[]) {
  const rows = words.length
    ? await prisma.vocabulary.findMany({
        where: { word: { in: words.map(word => word.lemma) } },
        select: { id: true, word: true, meaning: true },
        orderBy: { senseKey: 'asc' }
      })
    : []
  const byWord = new Map<string, (typeof rows)[number]>()
  for (const row of rows) if (!byWord.has(row.word)) byWord.set(row.word, row)
  const pool = loadVstPool()
  return words.map(item => {
    const position = pool.positions.get(item.lemma)
    const lists = position === undefined ? [] : pool.words[position].lists
    const row = byWord.get(item.lemma)
    return {
      wordId: row?.id ?? '',
      word: item.lemma,
      // 词书里没收的词用题库自带的释义
      meaning: row?.meaning || (position === undefined ? '' : pool.words[position].meaningZh),
      count: item.count,
      lists: VST_EXAM_LISTS.filter(list => lists.includes(list.code)).map(list => list.label)
    }
  })
}

export async function analyzeReading(accountId: string, learnerId: string, text: string) {
  const curve = await testCurve(learnerId)
  if (!curve) return { needTest: true as const }

  const pool = loadVstPool()
  const practiced = await practicedKnowledge(learnerId)
  const knownWord = (word: string): number => {
    const record = practiced.get(word)
    if (record !== undefined) return record
    const position = pool.positions.get(word)
    return position === undefined ? OUT_OF_POOL : curve.fit.known(position)
  }

  const words = countWords(tokenize(text), pool)
  const knownIn = (word: ReadingWord) => Math.max(knownWord(word.lemma), word.base ? knownWord(word.base) : 0)
  const { tokens, coverage } = coverageOf(words, knownIn)
  const position = (word: ReadingWord) => pool.positions.get(word.lemma) ?? pool.words.length
  const unknown = words
    .filter(word => knownIn(word) < UNKNOWN_BELOW)
    .sort((a, b) => b.count - a.count || position(a) - position(b))
  const member = await hasPermission(accountId, PERMISSIONS.ENGLISH_BOOKS_ALL)

  return {
    needTest: false as const,
    coverage,
    level: readingLevel(coverage),
    tokens,
    unknownCount: unknown.length,
    vocabulary: curve.score,
    locked: !member,
    unknownWords: member ? await describeWords(unknown.slice(0, UNKNOWN_LIMIT)) : [],
    lists: member
      ? VST_EXAM_LISTS.map(list => {
          const listWords = pool.words.filter(word => word.lists.includes(list.code))
          const known = Math.round(listWords.reduce((sum, word) => sum + knownWord(word.word), 0))
          return { code: list.code, label: list.label, size: listWords.length, known }
        })
      : []
  }
}
