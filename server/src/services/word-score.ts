/**
 * 单词掌握分（满分 100）：表示「记得多牢」，和复习算法用同一份记忆数据。
 *
 * 总分 = 认读分（最高 90）+ 拼写加分（最高 10）。认得熟就算掌握，会写是加分。
 * 认读、拼写各项按 FSRS 的稳定期（能记多久）换算：约 1 周 70、1 个月 80、3 个月 90。
 * 分数按「天」结算一次（与 daily_word_review 对齐），今日分按「次」实时更新。
 *
 * 规则（产品已确认）：
 * - 第一次答对即到 60。
 * - 之后答对：按稳定期给分，一天最多涨 10；答对不降分。
 * - 答错扣 10；连续错 2 次且仍高于 60 的拉回 60。
 * - 默写、听写、闪记拼对，同时记一次认读答对（认读当天练过的以它自己的为准）。
 *   跟写是照着打，认读最多带到 40。拼错不扣认读分。
 */
export type ScoreOutcome = 'good' | 'hard' | 'again'
export type TypingModeName = 'follow' | 'self' | 'recall' | 'dictation'

export const SCORE_MAX = 99
export const SCORE_BASE = 60
export const DAILY_SCORE_MAX = 100
/** 一天最多涨这么多：同一天连着答对会把稳定期抬得很快。 */
export const SCORE_DAILY_GAIN = 10
export const SCORE_PENALTY = 10
/** 稳定期约 2.3 天（第一次学会）记 60 分，每长 10 倍加 19 分。 */
const BASE_STABILITY_DAYS = 2.3
const SCORE_PER_DECADE = 19

export const RECOGNIZE_MAX = 90
export const SPELL_BONUS_MAX = 10
export const FOLLOW_RECOGNIZE = 40
/** 这些拼读方式要靠记忆拼出来，拼对即说明认得。 */
const RECALL_MODES: readonly TypingModeName[] = ['self', 'recall', 'dictation']

export const TYPING_MODE_WEIGHTS: Record<TypingModeName, number> = {
  follow: 0.3,
  self: 0.7,
  recall: 1,
  dictation: 1
}

export interface WordScoreState {
  score: number
  /** 历史成功次数；第一次成功直接到 60。 */
  scoreSuccesses: number
  wrongStreak: number
}

export const EMPTY_WORD_SCORE_STATE: WordScoreState = {
  score: 0,
  scoreSuccesses: 0,
  wrongStreak: 0
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(SCORE_MAX, Math.round(value)))
}

/** 认读类技能最高 90，拼写类最高 99（换成加分后最高 10）。 */
export function laneMax(skill: string): number {
  return skill === 'reading' || skill === 'listening' ? RECOGNIZE_MAX : SCORE_MAX
}

export function spellingBonus(write: number): number {
  return Math.round((Math.max(0, Math.min(write, SCORE_MAX)) / SCORE_MAX) * SPELL_BONUS_MAX)
}

export function recalledInTyping(modes: Record<string, { correct: number }>): boolean {
  return RECALL_MODES.some(mode => (modes[mode]?.correct ?? 0) > 0)
}

/** 分数对应的展示标签。 */
export function scoreLabel(score: number): string {
  if (score >= 90) return '掌握'
  if (score >= 80) return '熟练'
  if (score >= 70) return '熟悉'
  if (score >= 60) return '了解'
  return '生疏'
}

/** 按记忆稳定期（天）换算分数。 */
export function scoreFromStability(days: number): number {
  if (!(days > 0)) return 0
  return clampScore(SCORE_BASE + SCORE_PER_DECADE * Math.log10(days / BASE_STABILITY_DAYS))
}

/**
 * 应用一次按天结算的分数事件；stability 是结算后的 FSRS 稳定期（天）。
 * 入参不修改原对象，返回新的分数状态。
 */
export function applyScoreOutcome(
  state: WordScoreState,
  outcome: ScoreOutcome,
  stability: number,
  max: number = SCORE_MAX
): WordScoreState {
  const current = Math.min(state.score, max)
  if (outcome === 'again') {
    const wrongStreak = state.wrongStreak + 1
    let score = Math.max(0, current - SCORE_PENALTY)
    if (wrongStreak === 2 && score > SCORE_BASE) score = SCORE_BASE
    return { score, scoreSuccesses: state.scoreSuccesses, wrongStreak }
  }

  const score =
    state.scoreSuccesses === 0
      ? Math.max(current, SCORE_BASE)
      : Math.max(current, Math.min(scoreFromStability(stability), current + SCORE_DAILY_GAIN))
  return { score: Math.min(clampScore(score), max), scoreSuccesses: state.scoreSuccesses + 1, wrongStreak: 0 }
}

/**
 * 今日分：按次更新，隔天自然清零。
 * 当天第一次答对 +60；之后答对 +10；答错 −10；范围 0–100。
 */
export function nextDailyScore(current: number, isCorrect: boolean, correctCountBefore: number): number {
  if (!isCorrect) return Math.max(0, Math.min(DAILY_SCORE_MAX, current - 10))
  const gain = correctCountBefore === 0 ? 60 : 10
  return Math.max(0, Math.min(DAILY_SCORE_MAX, current + gain))
}

export interface TypingScoreInput {
  follow?: number
  self?: number
  recall?: number
  dictation?: number
}

/** 拼读综合分：按模式难度加权后取最大。跟写权重最低，默写/听写最高。 */
export function typingCompositeScore(input: TypingScoreInput | null | undefined): number {
  if (!input) return 0
  const weighted = (Object.keys(TYPING_MODE_WEIGHTS) as TypingModeName[]).map(mode => {
    const raw = input[mode] ?? 0
    return Math.round(raw * TYPING_MODE_WEIGHTS[mode])
  })
  return clampScore(Math.max(0, ...weighted))
}

export interface SkillScorePart {
  score: number
  practiced: boolean
}

export interface WordScoreBreakdown {
  recognize: number
  write: number
  overall: number
  typing: number
  recognizePracticed: boolean
  writePracticed: boolean
}

export interface WordScoreParts {
  reading?: SkillScorePart | null
  listening?: SkillScorePart | null
  writing?: SkillScorePart | null
  typing?: (TypingScoreInput & { practiced: boolean }) | null
}

/**
 * 合成一个词的总分：
 * - 认读 = max(reading, listening)，跟写过的至少 40，最高 90；
 *   默写等带来的认读分在结算时记进 reading，不在这里推算。
 * - 拼写 = max(writing, 拼读综合)；
 * - 总分 = 认读 + 拼写加分。
 */
export function composeWordScore(parts: WordScoreParts): WordScoreBreakdown {
  const reading = parts.reading?.practiced ? parts.reading.score : null
  const listening = parts.listening?.practiced ? parts.listening.score : null
  const typingPracticed = !!parts.typing?.practiced
  const typing = typingPracticed ? typingCompositeScore(parts.typing) : null
  const followed = typingPracticed && (parts.typing?.follow ?? 0) > 0

  const recognizeCandidates = [reading, listening, followed ? FOLLOW_RECOGNIZE : null]
    .filter((value): value is number => value != null)
  const recognize = Math.min(RECOGNIZE_MAX, Math.max(0, ...recognizeCandidates))
  const recognizePracticed = recognizeCandidates.length > 0

  const writing = parts.writing?.practiced ? parts.writing.score : null
  const writeCandidates = [writing, typing].filter((value): value is number => value != null)
  const write = clampScore(Math.max(0, ...writeCandidates))
  const writePracticed = writeCandidates.length > 0

  return {
    recognize,
    write,
    overall: recognize + spellingBonus(write),
    typing: clampScore(typing ?? 0),
    recognizePracticed,
    writePracticed
  }
}
