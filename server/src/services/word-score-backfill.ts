/**
 * 历史单词峰值电量回填。打分规则改动后，服务启动时在后台自动跑一次（见 bootstrap.ts），
 * 线上不需要手工命令；本地也可以用 npm run backfill:word-scores 重跑。
 *
 * 数据来源优先级：
 * 1. daily_word_review：按天回放真实作答结果，按「记忆电量」状态机推进峰值（重放 FSRS
 *    只为补建缺失的认读记录，峰值本身不再依赖稳定期）；
 * 2. 没有每日聚合的旧统计：按 practice_count / correct_count 交替回放一个保守序列，
 *    作为历史基线；之后的练习会按标准规则继续累加。
 *
 * 每个词一个 Serializable 事务：和练习接口撞上时数据库让回填重读重算，不会盖掉新的作答。
 * 可重复执行。
 */
import type { DailyWordReview, Prisma, TypingModeStat, VocabularyStat } from '@prisma/client'
import prisma from '../prisma/client'
import { runSerializable } from '../prisma/tx'
import { todayKey } from '../utils/date-key'
import { normalizeModeStats, withRecognizedCredit } from './mode-stats'
import {
  buildFsrsFieldsFromStat,
  fsrsWriteFields,
  processPracticeWithRating,
  type FsrsStatFields
} from './review-engine.service'
import { gradeDailyReview } from './screening-logic'
import { TYPING_MODE_ORDER } from './typing-logic'
import { activityWeight, applyScoreOutcome, EMPTY_WORD_SCORE_STATE, recalledInTyping, type WordScoreState } from './word-score'
import { refreshWordScoreInTx } from './word-score.service'

/** 打分规则版本。改了打分规则、需要重算历史分数时换一个值。 */
export const WORD_SCORE_RULE_VERSION = 'battery-v1'
export const BACKFILL_VERSION_KEY = 'word_score.backfill_version'
/** 和练习接口撞车时的重试次数。 */
const WORD_ATTEMPTS = 10

/** 按天重放一行：峰值按记忆电量状态机推进；FSRS 卡片只为补建缺失的认读记录。 */
function replayRow(
  states: Map<string, WordScoreState>,
  cards: Map<string, FsrsStatFields>,
  key: string,
  row: DailyWordReview,
  correctCount: number,
  weight: number = 1
) {
  const { name, grade } = gradeDailyReview(row.firstTryCorrect, row.lastCorrect)
  const card = processPracticeWithRating(cards.get(key) ?? {}, grade, row.lastCorrect, row.updatedAt)
  cards.set(key, card)
  states.set(key, applyScoreOutcome(states.get(key) ?? EMPTY_WORD_SCORE_STATE, name, correctCount, weight))
}

/**
 * 旧数据没有每日聚合时，用「对、错交替」构造一条确定性的历史序列：
 * 先对后错、耗尽一方后补另一方。高正确率会以成功收尾，低正确率以失败收尾。
 */
function seedState(practiceCount: number, correctCount: number, weight: number = 1): WordScoreState | null {
  if (practiceCount <= 0) return null
  let correct = Math.max(0, Math.min(practiceCount, correctCount))
  let wrong = practiceCount - correct
  let state = EMPTY_WORD_SCORE_STATE
  let takeCorrect = true
  while (correct > 0 || wrong > 0) {
    const good = correct > 0 && (takeCorrect || wrong === 0)
    state = applyScoreOutcome(state, good ? 'good' : 'again', good ? 1 : 0, weight)
    if (good) correct--
    else wrong--
    takeCorrect = !takeCorrect
  }
  return state
}

/** 由一个词的全部记录算出各技能应有的分数，不读写数据库。 */
export function replayWordScores(
  rows: DailyWordReview[],
  vocabStats: VocabularyStat[],
  typingStats: TypingModeStat[],
  now: Date
) {
  const today = todayKey(now)
  const vocab = new Map<string, WordScoreState>()
  const typing = new Map<string, WordScoreState>()
  const vocabCards = new Map<string, FsrsStatFields>()
  const typingCards = new Map<string, FsrsStatFields>()
  const dailyVocab = new Set<string>()
  const dailyTyping = new Set<string>()
  const ownRecognition = new Set(
    rows.filter(row => row.skill === 'reading' || row.skill === 'listening').map(row => row.date)
  )
  /** 由拼写带来的认读次数。 */
  let credits = 0
  const creditedToday: DailyWordReview[] = []

  // 同一天先回放认读，和运行时一样：认读当天练过的以它自己的为准。
  const ordered = [...rows].sort((a, b) =>
    a.date.localeCompare(b.date) ||
    Number(a.skill === 'typing') - Number(b.skill === 'typing') ||
    a.createdAt.getTime() - b.createdAt.getTime()
  )
  for (const row of ordered) {
    // 今天还没改对、也没记过分的行留待运行时结算（与 settleDailyReviews 的规则一致）。
    if (row.date === today && !row.lastCorrect && !row.scoreSettledAt) continue

    if (row.skill !== 'typing') {
      replayRow(vocab, vocabCards, row.skill, row, row.correctCount, activityWeight(row.skill))
      dailyVocab.add(row.skill)
      continue
    }
    const modes = normalizeModeStats(row.modeStats)
    for (const mode of Object.keys(modes)) {
      const attempt = modes[mode]
      if (!attempt || attempt.attempts <= 0) continue
      replayRow(typing, typingCards, mode, row, attempt.correct, activityWeight(mode))
      dailyTyping.add(mode)
    }
    const correct = gradeDailyReview(row.firstTryCorrect, row.lastCorrect).name !== 'again'
    if (correct && recalledInTyping(modes) && !ownRecognition.has(row.date)) {
      const recalledCorrect = ['self', 'recall', 'dictation'].reduce(
        (sum, mode) => sum + (modes[mode]?.correct ?? 0),
        0
      )
      replayRow(vocab, vocabCards, 'reading', row, recalledCorrect, activityWeight('reading'))
      credits++
      if (row.date === today) creditedToday.push(row)
    }
  }

  // 没有每日聚合的旧统计：用累计对错构造历史基线。
  for (const stat of vocabStats) {
    if (dailyVocab.has(stat.type) || stat.practiceCount <= (stat.type === 'reading' ? credits : 0)) continue
    const state = seedState(stat.practiceCount, stat.correctCount, activityWeight(stat.type))
    if (!state || state.score <= (vocab.get(stat.type)?.score ?? -1)) continue
    vocab.set(stat.type, state)
  }

  const hasRecognition = vocabStats.some(stat => stat.type === 'reading' || stat.type === 'listening')
  const byMode = [...typingStats].sort(
    (a, b) => TYPING_MODE_ORDER.indexOf(a.mode as never) - TYPING_MODE_ORDER.indexOf(b.mode as never)
  )
  for (const stat of byMode) {
    if (dailyTyping.has(stat.mode)) continue
    const state = seedState(stat.practiceCount, stat.correctCount, activityWeight(stat.mode))
    if (!state) continue
    typing.set(stat.mode, state)

    const recalled = recalledInTyping({ [stat.mode]: { correct: stat.correctCount } })
    if (!recalled || hasRecognition || vocab.has('reading')) continue
    const recognized = seedState(stat.correctCount, stat.correctCount, activityWeight('reading'))
    if (!recognized) continue
    vocab.set('reading', recognized)
    vocabCards.set('reading', {
      ...buildFsrsFieldsFromStat(stat, now),
      practiceCount: stat.correctCount,
      correctCount: stat.correctCount
    })
  }

  return { vocab, typing, vocabCards, creditedToday }
}

async function backfillWordInTx(tx: Prisma.TransactionClient, learnerId: string, wordId: string, now: Date) {
  const where = { learnerId, wordId }
  const today = todayKey(now)
  const [rows, vocabStats, typingStats] = await Promise.all([
    tx.dailyWordReview.findMany({ where }),
    tx.vocabularyStat.findMany({ where }),
    tx.typingModeStat.findMany({ where })
  ])
  const { vocab, typing, vocabCards, creditedToday } = replayWordScores(rows, vocabStats, typingStats, now)

  for (const { type } of vocabStats) {
    await tx.vocabularyStat.update({
      where: { learnerId_wordId_type: { ...where, type } },
      data: { ...(vocab.get(type) ?? EMPTY_WORD_SCORE_STATE) }
    })
  }
  // 只由拼写带出认读的词，补建认读记录。
  for (const [type, state] of vocab) {
    const card = vocabCards.get(type)
    if (!card || vocabStats.some(stat => stat.type === type)) continue
    await tx.vocabularyStat.create({ data: { ...where, type, ...fsrsWriteFields(card), ...state } })
  }
  for (const { mode } of typingStats) {
    await tx.typingModeStat.update({
      where: { learnerId_wordId_mode: { ...where, mode } },
      data: { ...(typing.get(mode) ?? EMPTY_WORD_SCORE_STATE) }
    })
  }

  // 标记已回放的每日行，运行时不再重复计分。
  await tx.dailyWordReview.updateMany({
    where: { ...where, scoreSettledAt: null, OR: [{ date: { not: today } }, { lastCorrect: true }] },
    data: { scoreSettledAt: now }
  })
  for (const row of creditedToday) {
    await tx.dailyWordReview.update({
      where: { learnerId_wordId_skill_date: { ...where, skill: row.skill, date: row.date } },
      data: { modeStats: withRecognizedCredit(row.modeStats) }
    })
  }

  if (vocab.size || typing.size || rows.some(row => row.date === today)) {
    await refreshWordScoreInTx(tx, learnerId, wordId, now)
  } else {
    await tx.wordScore.deleteMany({ where })
  }
}

export async function backfillWord(learnerId: string, wordId: string, now: Date = new Date()): Promise<void> {
  await runSerializable(tx => backfillWordInTx(tx, learnerId, wordId, now), WORD_ATTEMPTS)
}

async function listWordIds(learnerId: string): Promise<string[]> {
  const query = { where: { learnerId }, select: { wordId: true }, distinct: ['wordId' as const] }
  const groups = await Promise.all([
    prisma.dailyWordReview.findMany(query),
    prisma.vocabularyStat.findMany(query),
    prisma.typingModeStat.findMany(query),
    prisma.wordScore.findMany(query)
  ])
  return [...new Set(groups.flat().map(row => row.wordId))]
}

export interface BackfillResult {
  words: number
  failed: number
}

/** 回填全部（或指定）学习者。单个词失败只记数，不影响其它词。 */
export async function backfillWordScores(learnerId?: string): Promise<BackfillResult> {
  const learners = await prisma.learner.findMany({
    where: learnerId ? { id: learnerId } : {},
    select: { id: true },
    orderBy: { createdAt: 'asc' }
  })
  const result: BackfillResult = { words: 0, failed: 0 }
  for (const learner of learners) {
    for (const wordId of await listWordIds(learner.id)) {
      try {
        await backfillWord(learner.id, wordId)
        result.words++
      } catch (error) {
        result.failed++
        console.error(`[word-score] 回填失败 learner=${learner.id} word=${wordId}:`, error)
      }
    }
  }
  return result
}

/** 当前规则版本还没回填过才跑；全部成功后记下版本。返回 null 表示已经回填过。 */
export async function runWordScoreBackfillOnce(): Promise<BackfillResult | null> {
  const key = BACKFILL_VERSION_KEY
  const marker = await prisma.systemSetting.findUnique({ where: { key } })
  if (marker?.value === WORD_SCORE_RULE_VERSION) return null

  console.log('[word-score] 开始回填历史分数…')
  const result = await backfillWordScores()
  console.log(`[word-score] 回填结束：成功 ${result.words} 个词，失败 ${result.failed} 个`)
  if (!result.failed) {
    await prisma.systemSetting.upsert({
      where: { key },
      create: { key, value: WORD_SCORE_RULE_VERSION },
      update: { value: WORD_SCORE_RULE_VERSION }
    })
  }
  return result
}
