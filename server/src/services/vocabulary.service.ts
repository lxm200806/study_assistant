import prisma from '../prisma/client'
import { WORD_TYPES, WordType } from '../types'
import { computeDisplayMastery } from './review-engine.service'
import { isPhraseWord } from '../utils/word-kind'

export async function getVocabulary(page: number = 1, limit: number = 20) {
  const skip = (page - 1) * limit

  return prisma.vocabulary.findMany({
    skip,
    take: limit,
    orderBy: { createdAt: 'desc' }
  })
}

export async function getVocabularyById(id: string) {
  return prisma.vocabulary.findFirst({
    where: { id }
  })
}

export async function getRandomVocabulary(count: number = 10) {
  const allWords = await prisma.vocabulary.findMany()
  const shuffled = allWords.sort(() => Math.random() - 0.5)
  return shuffled.slice(0, count)
}

export async function getVocabularyStats(userId: string, type?: WordType) {
  const where: any = { learnerId: userId, type: type ?? { in: WORD_TYPES } }

  return prisma.vocabularyStat.findMany({
    where,
    include: { word: true }
  })
}

export async function getTrainingStats(userId: string) {
  const stats = await prisma.vocabularyStat.findMany({
    where: { learnerId: userId, type: { in: WORD_TYPES } },
    select: {
      type: true,
      practiceCount: true,
      reps: true,
      retrievability: true,
      word: { select: { word: true } }
    }
  })

  type TrainingStatRow = (typeof stats)[number]
  type SkillSummary = {
    total: number
    mastered: number
    avgMastery: number
    phraseTotal: number
    phraseMastered: number
  }
  const result: Record<string, SkillSummary> = {
    listening: { total: 0, mastered: 0, avgMastery: 0, phraseTotal: 0, phraseMastered: 0 },
    speaking: { total: 0, mastered: 0, avgMastery: 0, phraseTotal: 0, phraseMastered: 0 },
    reading: { total: 0, mastered: 0, avgMastery: 0, phraseTotal: 0, phraseMastered: 0 },
    writing: { total: 0, mastered: 0, avgMastery: 0, phraseTotal: 0, phraseMastered: 0 }
  }
  const masteryOf = (stat: TrainingStatRow) =>
    computeDisplayMastery(stat.reps, stat.retrievability)

  for (const key of Object.keys(result)) {
    const typeStats = stats.filter(s => s.type === key)
    // 「词汇统计」只数单词，短语单独统计，避免单词数虚高。
    const wordStats = typeStats.filter(s => !isPhraseWord(s.word?.word))
    const phraseStats = typeStats.filter(s => isPhraseWord(s.word?.word))
    const total = wordStats.length
    const mastered = wordStats.filter(s => masteryOf(s) >= 4).length
    const avgMastery = total > 0
      ? Math.round(wordStats.reduce((sum, s) => sum + masteryOf(s), 0) / total)
      : 0
    result[key] = {
      total,
      mastered,
      avgMastery,
      phraseTotal: phraseStats.length,
      phraseMastered: phraseStats.filter(s => masteryOf(s) >= 4).length
    }
  }

  return result
}
