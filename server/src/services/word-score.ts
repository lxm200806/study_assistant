/**
 * 单词记忆电量（满分 100）：显示值 = 峰值 × 剩余保持率，随 FSRS 遗忘曲线往下掉，
 * 到期见底（见 word-score-logic.ts 的 effectiveBattery）。
 *
 * 这里的 score 是**峰值电量**（长期掌握度，按天结算一次）：
 * - 第一次练对到 60×w；之后全程对的 +10~16×w（按当天答对遍数），改对的 +5×w；
 * - 答错 −10；连续错 2 次且仍高于 60 的拉回 60；
 * - 封顶 100。
 *
 * 合成：认读峰值占 9 成、拼写峰值占 1 成。默写/听写/闪记拼对每天带动一次认读
 * （在结算层记进 reading）；跟打是照着打，只以 w=0.3 充拼写，不带动认读。
 * 详见 doc/algorithms/03-word-score.md。
 */
export type ScoreOutcome = 'good' | 'hard' | 'again'
export type TypingModeName = 'follow' | 'self' | 'recall' | 'dictation'

export const SCORE_MAX = 100
export const SCORE_BASE = 60
export const DAILY_SCORE_MAX = 100
/** 全程对的每日基础增益；每多答对一遍 +2，最多计入 3 遍（封顶 +16）。 */
export const SCORE_DAILY_GAIN = 10
export const SCORE_VOLUME_STEP = 2
export const SCORE_VOLUME_CAP = 3
/** 当天有错但最后改对（Hard）的每日增益。 */
export const SCORE_HARD_GAIN = 5
export const SCORE_PENALTY = 10
/** 词级峰值 = 认读 × 0.9 + 拼写 × 0.1：会认是掌握，会写是加分。 */
export const RECOGNIZE_SHARE = 0.9
export const WRITE_SHARE = 0.1

/** 拼读模式权重：照着打最低，默写/听写最高；也用作每日增益的活动权重。 */
export const TYPING_MODE_WEIGHTS: Record<TypingModeName, number> = {
  follow: 0.3,
  self: 0.7,
  recall: 1,
  dictation: 1
}
/** 这些拼读方式要靠记忆拼出来，拼对即说明认得。 */
const RECALL_MODES: readonly TypingModeName[] = ['self', 'recall', 'dictation']

/** 活动权重：认读/听力/口语/拼写 = 1，拼读模式按上表。 */
export function activityWeight(skillOrMode: string): number {
  return TYPING_MODE_WEIGHTS[skillOrMode as TypingModeName] ?? 1
}

export interface WordScoreState {
  /** 峰值电量 0–100。 */
  score: number
  /** 历史成功次数；第一次成功直接到 60×w。 */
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

export function recalledInTyping(modes: Record<string, { correct: number }>): boolean {
  return RECALL_MODES.some(mode => (modes[mode]?.correct ?? 0) > 0)
}

/** 峰值对应的展示标签。 */
export function scoreLabel(score: number): string {
  if (score >= 90) return '掌握'
  if (score >= 80) return '熟练'
  if (score >= 70) return '熟悉'
  if (score >= 60) return '了解'
  return '生疏'
}

/**
 * 应用一次按天结算的峰值事件；correctCount 是当天该技能线答对次数，
 * weight 是活动权重（activityWeight）。入参不修改原对象，返回新的峰值状态。
 */
export function applyScoreOutcome(
  state: WordScoreState,
  outcome: ScoreOutcome,
  correctCount: number,
  weight: number = 1
): WordScoreState {
  const current = Math.min(state.score, SCORE_MAX)
  if (outcome === 'again') {
    const wrongStreak = state.wrongStreak + 1
    let score = Math.max(0, current - SCORE_PENALTY)
    if (wrongStreak === 2 && score > SCORE_BASE) score = SCORE_BASE
    return { score, scoreSuccesses: state.scoreSuccesses, wrongStreak }
  }

  // 首次成功地板 60×w；之后按当天遍数给增益（Hard 只有基础增益的一半）。
  const firstFloor = Math.round(SCORE_BASE * weight)
  const gain =
    outcome === 'hard'
      ? Math.round(SCORE_HARD_GAIN * weight)
      : Math.round(
          (SCORE_DAILY_GAIN + SCORE_VOLUME_STEP * Math.min(SCORE_VOLUME_CAP, Math.max(0, correctCount - 1))) *
            weight
        )
  const score =
    state.scoreSuccesses === 0 ? Math.max(current, firstFloor) : Math.min(SCORE_MAX, current + gain)
  return { score: clampScore(score), scoreSuccesses: state.scoreSuccesses + 1, wrongStreak: 0 }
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

/**
 * 拼读综合峰值：取各模式峰值的最大值。
 * 各模式峰值在结算时已按活动权重增长（跟打涨得慢），这里不再二次加权。
 */
export function typingCompositeScore(input: TypingScoreInput | null | undefined): number {
  if (!input) return 0
  return clampScore(
    Math.max(input.follow ?? 0, input.self ?? 0, input.recall ?? 0, input.dictation ?? 0)
  )
}

export interface SkillScorePart {
  score: number
  practiced: boolean
}

export interface WordScoreBreakdown {
  /** 认读峰值 0–100。 */
  recognize: number
  /** 拼写峰值 0–100。 */
  write: number
  /** 词级峰值 = round(0.9×认读 + 0.1×拼写)，0–100。 */
  overall: number
  /** 拼读综合峰值 0–100。 */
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
 * 合成一个词的峰值：
 * - 认读 = max(reading, listening)；默写等带来的认读在结算时记进 reading，不在这里推算；
 * - 拼写 = max(writing, 拼读综合)；
 * - 词级峰值 = 认读 × 0.9 + 拼写 × 0.1。
 */
export function composeWordScore(parts: WordScoreParts): WordScoreBreakdown {
  const reading = parts.reading?.practiced ? parts.reading.score : null
  const listening = parts.listening?.practiced ? parts.listening.score : null
  const typingPracticed = !!parts.typing?.practiced
  const typing = typingPracticed ? typingCompositeScore(parts.typing) : null

  const recognizeCandidates = [reading, listening]
    .filter((value): value is number => value != null)
  const recognize = clampScore(Math.max(0, ...recognizeCandidates))
  const recognizePracticed = recognizeCandidates.length > 0

  const writing = parts.writing?.practiced ? parts.writing.score : null
  const writeCandidates = [writing, typing].filter((value): value is number => value != null)
  const write = clampScore(Math.max(0, ...writeCandidates))
  const writePracticed = writeCandidates.length > 0

  return {
    recognize,
    write,
    overall: clampScore(Math.round(RECOGNIZE_SHARE * recognize + WRITE_SHARE * write)),
    typing: clampScore(typing ?? 0),
    recognizePracticed,
    writePracticed
  }
}
