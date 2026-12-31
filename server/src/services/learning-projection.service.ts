import prisma from '../prisma/client'

const MAX_LEARNERS = 256
const MAX_WORDS_PER_LEARNER = 20_000
const BATCH_SIZE = 500
const pending = new Map<string, Set<string>>()
let active: Promise<void> | undefined

export function enqueueLearningProjectionRefresh(learnerId: string, wordIds: readonly string[]): void {
  if (wordIds.length === 0) return
  if (!pending.has(learnerId) && pending.size >= MAX_LEARNERS) return
  const ids = pending.get(learnerId) ?? new Set<string>()
  for (const wordId of wordIds) {
    if (ids.size >= MAX_WORDS_PER_LEARNER) break
    if (wordId) ids.add(wordId)
  }
  pending.set(learnerId, ids)
}

async function refreshProjection(learnerId: string, wordIds: string[]): Promise<void> {
  const [stats, typing, scores] = await Promise.all([
    prisma.vocabularyStat.findMany({ where: { learnerId, wordId: { in: wordIds } }, select: { wordId: true, type: true, practiceCount: true, due: true, recentLapse: true } }),
    prisma.typingModeStat.findMany({ where: { learnerId, wordId: { in: wordIds } }, select: { wordId: true, mode: true, practiceCount: true, due: true, recentLapse: true } }),
    prisma.wordScore.findMany({ where: { learnerId, wordId: { in: wordIds } }, select: { wordId: true, score: true, practiced: true } })
  ])
  const byWord = new Map<string, { practiced: boolean; dueAt: Date | null; weak: boolean; practiceTypes: Set<string> }>()
  const add = (wordId: string, type: string, practiceCount: number, due: Date | null, recentLapse: boolean) => {
    const current = byWord.get(wordId) ?? { practiced: false, dueAt: null, weak: false, practiceTypes: new Set<string>() }
    current.practiced ||= practiceCount > 0
    if (practiceCount > 0) current.practiceTypes.add(type)
    current.weak ||= recentLapse
    if (due != null && (current.dueAt == null || due < current.dueAt)) current.dueAt = due
    byWord.set(wordId, current)
  }
  for (const row of stats) add(row.wordId, row.type, row.practiceCount, row.due, row.recentLapse)
  for (const row of typing) add(row.wordId, 'typing', row.practiceCount, row.due, row.recentLapse)
  const scoreByWord = new Map(scores.map(row => [row.wordId, row]))
  const now = Date.now()
  const rows = wordIds.map(wordId => {
    const state = byWord.get(wordId) ?? { practiced: false, dueAt: null, weak: false, practiceTypes: new Set<string>() }
    const score = scoreByWord.get(wordId)
    const value = score?.score ?? 0
    return {
      learnerId, wordId,
      practiced: state.practiced || score?.practiced === true,
      dueAt: state.dueAt,
      weak: state.weak || (state.dueAt != null && state.dueAt.getTime() <= now) || value < 60,
      score: value,
      practiceTypes: [...state.practiceTypes],
      updatedAt: new Date()
    }
  })
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE)
    await prisma.$transaction(async tx => {
      await tx.learningWordProjection.deleteMany({ where: { learnerId, wordId: { in: batch.map(row => row.wordId) } } })
      await tx.learningWordProjection.createMany({ data: batch })
    })
  }
}

export async function loadLearningProjection(learnerId: string, wordIds: readonly string[]) {
  if (wordIds.length === 0) return []
  return prisma.learningWordProjection.findMany({
    where: { learnerId, wordId: { in: [...wordIds] } },
    select: { wordId: true, practiced: true, dueAt: true, weak: true, practiceTypes: true, score: true }
  })
}

export async function drainLearningProjectionJob(): Promise<void> {
  if (active) return active
  const next = pending.entries().next().value as [string, Set<string>] | undefined
  if (!next) return
  const [learnerId, ids] = next
  pending.delete(learnerId)
  active = refreshProjection(learnerId, [...ids]).finally(() => { active = undefined })
  return active
}
