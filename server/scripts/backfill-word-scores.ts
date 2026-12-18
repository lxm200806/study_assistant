/**
 * 回填单词掌握分（0–99）。
 *
 * 数据来源优先级：
 * 1. daily_word_review：按天回放真实作答结果（最准确）；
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
import { normalizeModeStats } from '../src/services/mode-stats'
import {
  applyScoreOutcome,
  composeWordScore,
  EMPTY_WORD_SCORE_STATE,
  type ScoreOutcome,
  type WordScoreState
} from '../src/services/word-score'

const prisma = new PrismaClient()

interface ScoreColumns {
  score: number
  scoreSuccesses: number
  wrongStreak: number
  wrongStreakHigh: boolean
}

function emptyState(): WordScoreState {
  return { ...EMPTY_WORD_SCORE_STATE }
}

function scoreColumns(state: WordScoreState): ScoreColumns {
  return {
    score: state.score,
    scoreSuccesses: state.scoreSuccesses,
    wrongStreak: state.wrongStreak,
    wrongStreakHigh: state.wrongStreakHigh
  }
}

function applyTo(map: Map<string, WordScoreState>, key: string, outcome: ScoreOutcome) {
  map.set(key, applyScoreOutcome(map.get(key) ?? emptyState(), outcome))
}

/**
 * 旧数据没有每日聚合时，用「对、错交替」构造一条确定性的历史序列：
 * 先对后错、耗尽一方后补另一方。高正确率会以成功收尾，低正确率以失败收尾。
 */
function seedState(practiceCount: number, correctCount: number): WordScoreState | null {
  if (practiceCount <= 0) return null
  const successes = Math.max(0, Math.min(practiceCount, correctCount))
  let remainingCorrect = successes
  let remainingWrong = practiceCount - successes
  let state = emptyState()
  let takeCorrect = true

  while (remainingCorrect > 0 || remainingWrong > 0) {
    if (takeCorrect && remainingCorrect > 0) {
      state = applyScoreOutcome(state, 'good')
      remainingCorrect--
    } else if (remainingWrong > 0) {
      state = applyScoreOutcome(state, 'again')
      remainingWrong--
    } else {
      state = applyScoreOutcome(state, 'good')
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
    data: { score: 0, scoreSuccesses: 0, wrongStreak: 0, wrongStreakHigh: false }
  })
  await prisma.typingModeStat.updateMany({
    where: { learnerId },
    data: { score: 0, scoreSuccesses: 0, wrongStreak: 0, wrongStreakHigh: false }
  })

  // 2) 按天回放 daily_word_review。
  const rows = await prisma.dailyWordReview.findMany({
    where: { learnerId },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }]
  })
  const vocabStates = new Map<string, WordScoreState>()
  const typingStates = new Map<string, WordScoreState>()
  const dailyVocabKeys = new Set<string>()
  const dailyTypingKeys = new Set<string>()
  const settledRowIds: string[] = []

  for (const row of rows) {
    // 今天还没改对的行留待运行时结算（与 settleDailyReviews 的规则一致）。
    if (row.date === today && !row.lastCorrect) continue
    const outcome = gradeDailyReview(row.firstTryCorrect, row.lastCorrect).name

    if (row.skill === 'typing') {
      const modes = normalizeModeStats(row.modeStats)
      const keys = Object.keys(modes)
      for (const mode of keys) {
        if (modes[mode].attempts <= 0) continue
        const key = keyOf(row.wordId, mode)
        applyTo(typingStates, key, outcome)
        dailyTypingKeys.add(key)
      }
      if (!keys.length) {
        console.warn(`  跳过无 mode_stats 的拼读行 ${row.id}`)
        continue
      }
    } else {
      const key = keyOf(row.wordId, row.skill)
      applyTo(vocabStates, key, outcome)
      dailyVocabKeys.add(key)
    }
    settledRowIds.push(row.id)
  }

  // 3) 没有每日聚合的旧统计：用累计对错构造历史基线。
  const vocabStats = await prisma.vocabularyStat.findMany({ where: { learnerId } })
  const typingStats = await prisma.typingModeStat.findMany({ where: { learnerId } })
  let seeded = 0

  for (const stat of vocabStats) {
    if (stat.practiceCount <= 0) continue
    const key = keyOf(stat.wordId, stat.type)
    if (dailyVocabKeys.has(key)) continue
    const state = seedState(stat.practiceCount, stat.correctCount)
    if (!state) continue
    vocabStates.set(key, state)
    seeded++
  }

  for (const stat of typingStats) {
    if (stat.practiceCount <= 0) continue
    const key = keyOf(stat.wordId, stat.mode)
    if (dailyTypingKeys.has(key)) continue
    const state = seedState(stat.practiceCount, stat.correctCount)
    if (!state) continue
    typingStates.set(key, state)
    seeded++
  }

  // 4) 写回 stat 分数字段。
  let vocabUpdated = 0
  for (const stat of vocabStats) {
    const state = vocabStates.get(keyOf(stat.wordId, stat.type))
    if (!state) continue
    await prisma.vocabularyStat.update({
      where: { id: stat.id },
      data: scoreColumns(state)
    })
    vocabUpdated++
  }

  let typingUpdated = 0
  for (const stat of typingStats) {
    const state = typingStates.get(keyOf(stat.wordId, stat.mode))
    if (!state) continue
    await prisma.typingModeStat.update({
      where: { id: stat.id },
      data: scoreColumns(state)
    })
    typingUpdated++
  }

  // 5) 标记已回放的每日行，运行时不再重复计分。
  if (settledRowIds.length) {
    await prisma.dailyWordReview.updateMany({
      where: { id: { in: settledRowIds } },
      data: { scoreSettledAt: now }
    })
  }

  // 6) 重建词级综合分缓存。
  await prisma.wordScore.deleteMany({ where: { learnerId } })

  const wordIds = new Set<string>()
  for (const key of vocabStates.keys()) wordIds.add(key.slice(0, key.lastIndexOf(':')))
  for (const key of typingStates.keys()) wordIds.add(key.slice(0, key.lastIndexOf(':')))

  const todayRows = await prisma.dailyWordReview.findMany({
    where: { learnerId, date: today }
  })
  const todayByWord = new Map<string, Map<string, (typeof todayRows)[number]>>()
  for (const row of todayRows) {
    const map = todayByWord.get(row.wordId) ?? new Map()
    map.set(row.skill, row)
    todayByWord.set(row.wordId, map)
  }

  const wordScoreRows = [...wordIds].map(wordId => {
    const reading = vocabStates.get(keyOf(wordId, 'reading'))
    const listening = vocabStates.get(keyOf(wordId, 'listening'))
    const writing = vocabStates.get(keyOf(wordId, 'writing'))
    const typing = {
      follow: typingStates.get(keyOf(wordId, 'follow'))?.score ?? 0,
      self: typingStates.get(keyOf(wordId, 'self'))?.score ?? 0,
      recall: typingStates.get(keyOf(wordId, 'recall'))?.score ?? 0,
      dictation: typingStates.get(keyOf(wordId, 'dictation'))?.score ?? 0,
      practiced: ['follow', 'self', 'recall', 'dictation'].some(mode =>
        typingStates.has(keyOf(wordId, mode))
      )
    }
    const lifetime = composeWordScore({
      reading: reading ? { score: reading.score, practiced: true } : null,
      listening: listening ? { score: listening.score, practiced: true } : null,
      writing: writing ? { score: writing.score, practiced: true } : null,
      typing
    })

    const daily = todayByWord.get(wordId)
    const dailyReading = daily?.get('reading')
    const dailyListening = daily?.get('listening')
    const dailyWriting = daily?.get('writing')
    const dailyTyping = daily?.get('typing')
    const todayBreakdown = composeWordScore({
      reading: dailyReading
        ? { score: dailyReading.dailyScore, practiced: dailyReading.attempts > 0 }
        : null,
      listening: dailyListening
        ? { score: dailyListening.dailyScore, practiced: dailyListening.attempts > 0 }
        : null,
      writing: dailyWriting
        ? { score: dailyWriting.dailyScore, practiced: dailyWriting.attempts > 0 }
        : null,
      typing: dailyTyping
        ? { recall: dailyTyping.dailyScore, practiced: dailyTyping.attempts > 0 }
        : null
    })
    const hasToday = !!daily && [...daily.values()].some(row => row.attempts > 0)

    return {
      learnerId,
      wordId,
      score: lifetime.overall,
      recognizeScore: lifetime.recognize,
      writeScore: lifetime.write,
      typingScore: lifetime.typing,
      todayScore: hasToday ? todayBreakdown.overall : 0,
      todayDate: hasToday ? today : '',
      practiced: lifetime.recognizePracticed || lifetime.writePracticed,
      updatedAt: now
    }
  })

  if (wordScoreRows.length) {
    await prisma.wordScore.createMany({ data: wordScoreRows, skipDuplicates: true })
  }

  console.log(
    `  每日行 ${rows.length} 条（回放 ${settledRowIds.length}）· 旧数据补基线 ${seeded} 个` +
    ` · stat 更新 vocab ${vocabUpdated} / typing ${typingUpdated}` +
    ` · 词级分数 ${wordScoreRows.length} 个`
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
