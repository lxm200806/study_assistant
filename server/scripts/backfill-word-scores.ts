/**
 * 回填单词掌握分（满分 100）。打分规则改动后运行一次。
 *
 * 数据来源优先级：
 * 1. daily_word_review：按天回放真实作答结果，同时重放复习算法得到当时的记忆稳定期；
 * 2. 没有每日聚合的旧统计：按 practice_count / correct_count 交替回放一个保守序列，
 *    作为历史基线；之后的练习会按标准规则继续累加。
 *
 * 可重复执行：每次都会清空并重建 zy_usr_word_score，并重写 stat 上的分数字段。
 *
 * 用法：
 *   cd server
 *   npm run backfill:word-scores            # 所有学习者
 *   npm run backfill:word-scores -- --learner <learnerId>
 */
import { PrismaClient } from '@prisma/client'
import { todayKey } from '../src/utils/date-key'
import { gradeDailyReview } from '../src/services/screening-logic'
import { normalizeModeStats, withRecognizedCredit } from '../src/services/mode-stats'
import {
  buildFsrsFieldsFromStat,
  fsrsWriteFields,
  processPracticeWithRating,
  type FsrsStatFields
} from '../src/services/review-engine.service'
import {
  applyScoreOutcome,
  EMPTY_WORD_SCORE_STATE,
  laneMax,
  recalledInTyping,
  type WordScoreState
} from '../src/services/word-score'
import { refreshWordScoreInTx } from '../src/services/word-score.service'

const prisma = new PrismaClient()

interface ScoreColumns {
  score: number
  scoreSuccesses: number
  wrongStreak: number
}

function emptyState(): WordScoreState {
  return { ...EMPTY_WORD_SCORE_STATE }
}

function scoreColumns(state: WordScoreState): ScoreColumns {
  return {
    score: state.score,
    scoreSuccesses: state.scoreSuccesses,
    wrongStreak: state.wrongStreak
  }
}

type DailyRow = { firstTryCorrect: boolean; lastCorrect: boolean; updatedAt: Date }

/** 按天重放：先推进复习算法，再用当时的稳定期给分。 */
function applyTo(
  map: Map<string, WordScoreState>,
  cards: Map<string, FsrsStatFields>,
  key: string,
  row: DailyRow,
  max?: number
) {
  const { name, grade } = gradeDailyReview(row.firstTryCorrect, row.lastCorrect)
  const card = processPracticeWithRating(cards.get(key) ?? {}, grade, row.lastCorrect, row.updatedAt)
  cards.set(key, card)
  map.set(key, applyScoreOutcome(map.get(key) ?? emptyState(), name, card.stability, max))
}

/**
 * 旧数据没有每日聚合时，用「对、错交替」构造一条确定性的历史序列：
 * 先对后错、耗尽一方后补另一方。高正确率会以成功收尾，低正确率以失败收尾。
 */
function seedState(
  practiceCount: number,
  correctCount: number,
  stability: number,
  max?: number
): WordScoreState | null {
  if (practiceCount <= 0) return null
  const successes = Math.max(0, Math.min(practiceCount, correctCount))
  let remainingCorrect = successes
  let remainingWrong = practiceCount - successes
  let state = emptyState()
  let takeCorrect = true

  while (remainingCorrect > 0 || remainingWrong > 0) {
    if (takeCorrect && remainingCorrect > 0) {
      state = applyScoreOutcome(state, 'good', stability, max)
      remainingCorrect--
    } else if (remainingWrong > 0) {
      state = applyScoreOutcome(state, 'again', stability, max)
      remainingWrong--
    } else {
      state = applyScoreOutcome(state, 'good', stability, max)
      remainingCorrect--
    }
    takeCorrect = !takeCorrect
  }
  return state
}

function keyOf(wordId: string, skill: string): string {
  return `${wordId}:${skill}`
}

async function backfillLearner(learnerId: string, learnerName: string, now: Date) {
  const today = todayKey(now)
  console.log(`\n[learner ${learnerId}] ${learnerName}`)

  // 1) 清空分数字段，之后从每日行/旧统计重建。
  await prisma.vocabularyStat.updateMany({
    where: { learnerId },
    data: { score: 0, scoreSuccesses: 0, wrongStreak: 0 }
  })
  await prisma.typingModeStat.updateMany({
    where: { learnerId },
    data: { score: 0, scoreSuccesses: 0, wrongStreak: 0 }
  })

  // 2) 按天回放 daily_word_review。同一天先回放认读，和运行时一样：认读当天练过的以它自己的为准。
  const rows = await prisma.dailyWordReview.findMany({
    where: { learnerId },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }]
  })
  rows.sort((a, b) => a.date.localeCompare(b.date) || Number(a.skill === 'typing') - Number(b.skill === 'typing'))
  const vocabStates = new Map<string, WordScoreState>()
  const typingStates = new Map<string, WordScoreState>()
  const dailyVocabKeys = new Set<string>()
  const dailyTypingKeys = new Set<string>()
  let replayed = 0
  const vocabCards = new Map<string, FsrsStatFields>()
  const typingCards = new Map<string, FsrsStatFields>()
  const ownRecognition = new Set(
    rows.filter(row => row.skill === 'reading' || row.skill === 'listening').map(row => `${row.wordId}:${row.date}`)
  )
  /** 由拼写带来的认读次数。 */
  const credits = new Map<string, number>()
  const creditedToday: typeof rows = []

  for (const row of rows) {
    // 今天还没改对的行留待运行时结算（与 settleDailyReviews 的规则一致）。
    if (row.date === today && !row.lastCorrect) continue

    if (row.skill === 'typing') {
      const modes = normalizeModeStats(row.modeStats)
      const keys = Object.keys(modes)
      if (!keys.length) {
        console.warn(`  跳过无 mode_stats 的拼读行 ${row.wordId} ${row.date}`)
        continue
      }
      for (const mode of keys) {
        const key = keyOf(row.wordId, mode)
        applyTo(typingStates, typingCards, key, row)
        dailyTypingKeys.add(key)
      }
      const correct = gradeDailyReview(row.firstTryCorrect, row.lastCorrect).name !== 'again'
      if (correct && recalledInTyping(modes) && !ownRecognition.has(`${row.wordId}:${row.date}`)) {
        const key = keyOf(row.wordId, 'reading')
        applyTo(vocabStates, vocabCards, key, row, laneMax('reading'))
        credits.set(key, (credits.get(key) ?? 0) + 1)
        if (row.date === today) creditedToday.push(row)
      }
    } else {
      const key = keyOf(row.wordId, row.skill)
      applyTo(vocabStates, vocabCards, key, row, laneMax(row.skill))
      dailyVocabKeys.add(key)
    }
    replayed++
  }

  // 3) 没有每日聚合的旧统计：用累计对错构造历史基线。
  const vocabStats = await prisma.vocabularyStat.findMany({ where: { learnerId } })
  const typingStats = await prisma.typingModeStat.findMany({ where: { learnerId } })
  let seeded = 0

  for (const stat of vocabStats) {
    const key = keyOf(stat.wordId, stat.type)
    if (dailyVocabKeys.has(key) || stat.practiceCount <= (credits.get(key) ?? 0)) continue
    const state = seedState(stat.practiceCount, stat.correctCount, stat.stability, laneMax(stat.type))
    if (!state || state.score <= (vocabStates.get(key)?.score ?? -1)) continue
    vocabStates.set(key, state)
    seeded++
  }

  const hasRecognition = new Set(
    vocabStats.filter(stat => stat.type === 'reading' || stat.type === 'listening').map(stat => stat.wordId)
  )
  for (const stat of typingStats) {
    if (stat.practiceCount <= 0) continue
    const key = keyOf(stat.wordId, stat.mode)
    if (dailyTypingKeys.has(key)) continue
    const state = seedState(stat.practiceCount, stat.correctCount, stat.stability)
    if (!state) continue
    typingStates.set(key, state)
    seeded++

    const readingKey = keyOf(stat.wordId, 'reading')
    const recalled = recalledInTyping({ [stat.mode]: { correct: stat.correctCount } })
    if (!recalled || hasRecognition.has(stat.wordId) || vocabStates.has(readingKey)) continue
    const recognized = seedState(stat.correctCount, stat.correctCount, stat.stability, laneMax('reading'))
    if (!recognized) continue
    vocabStates.set(readingKey, recognized)
    vocabCards.set(readingKey, {
      ...buildFsrsFieldsFromStat(stat, now),
      practiceCount: stat.correctCount,
      correctCount: stat.correctCount
    })
  }

  // 4) 写回 stat 分数字段；只由拼写带出认读的词，补建认读记录。
  let vocabUpdated = 0
  const existingVocab = new Set(vocabStats.map(stat => keyOf(stat.wordId, stat.type)))
  for (const [key, state] of vocabStates) {
    const at = key.lastIndexOf(':')
    const id = { learnerId, wordId: key.slice(0, at), type: key.slice(at + 1) }
    if (existingVocab.has(key)) {
      await prisma.vocabularyStat.update({
        where: { learnerId_wordId_type: id },
        data: scoreColumns(state)
      })
    } else {
      const card = vocabCards.get(key)
      if (!card) continue
      await prisma.vocabularyStat.create({ data: { ...id, ...fsrsWriteFields(card), ...scoreColumns(state) } })
    }
    vocabUpdated++
  }

  let typingUpdated = 0
  for (const stat of typingStats) {
    const state = typingStates.get(keyOf(stat.wordId, stat.mode))
    if (!state) continue
    await prisma.typingModeStat.update({
      where: { learnerId_wordId_mode: { learnerId, wordId: stat.wordId, mode: stat.mode } },
      data: scoreColumns(state)
    })
    typingUpdated++
  }

  // 5) 标记已回放的每日行，运行时不再重复计分。
  await prisma.dailyWordReview.updateMany({
    where: { learnerId, OR: [{ date: { not: today } }, { lastCorrect: true }] },
    data: { scoreSettledAt: now }
  })
  for (const row of creditedToday) {
    await prisma.dailyWordReview.update({
      where: { learnerId_wordId_skill_date: { learnerId, wordId: row.wordId, skill: row.skill, date: row.date } },
      data: { modeStats: withRecognizedCredit(row.modeStats) }
    })
  }

  // 6) 重建词级总分缓存（和运行时用同一段代码）。
  await prisma.wordScore.deleteMany({ where: { learnerId } })

  const wordIds = new Set(rows.filter(row => row.date === today).map(row => row.wordId))
  for (const key of [...vocabStates.keys(), ...typingStates.keys()]) wordIds.add(key.slice(0, key.lastIndexOf(':')))
  for (const wordId of wordIds) await refreshWordScoreInTx(prisma, learnerId, wordId, now)

  console.log(
    `  每日行 ${rows.length} 条（回放 ${replayed}）· 旧数据补基线 ${seeded} 个` +
    ` · stat 更新 vocab ${vocabUpdated} / typing ${typingUpdated}` +
    ` · 词级分数 ${wordIds.size} 个`
  )
}
async function main() {
  const now = new Date()
  const learnerArgIndex = process.argv.indexOf('--learner')
  const learnerId = learnerArgIndex >= 0 ? process.argv[learnerArgIndex + 1] : undefined

  const learners = await prisma.learner.findMany({
    where: learnerId ? { id: learnerId } : {},
    select: { id: true, name: true },
    orderBy: { createdAt: 'asc' }
  })
  if (!learners.length) {
    console.log('没有找到学习者。')
    return
  }

  for (const learner of learners) {
    await backfillLearner(learner.id, learner.name, now)
  }
  console.log('\n回填完成。')
}

main()
  .catch(error => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
