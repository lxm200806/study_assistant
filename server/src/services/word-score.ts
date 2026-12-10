/**
 * 单词掌握分（0–99）。
 *
 * 和 FSRS 的分工：FSRS 决定「什么时候复习」，分数决定「现在掌握到什么程度」。
 * 分数按「天」结算一次（与 daily_word_review 对齐），今日分按「次」实时更新。
 *
 * 规则（产品已确认）：
 * - 60 分是基础：第一次答对即到 60。
 * - 之后答对：<80 时 +10；80–84 时 +5；>=85 时 +1，上限 99。
 * - 改对（Hard）增益减半；>=90 时改对不再加分。
 * - 失败：>=90 单次 −5（误触宽容），否则 −10。
 * - 连续错误：起始分 <90 时连错 2 次、起始分 >=90 时连错 3 次判定「忘记」，
 *   分数若仍高于 60 强制拉到 60；低于 60 继续按 −10 下降。
 * - 拼读带动认读：认读分数可由拼读推算，上限 85；认读不能反向带动拼读。
 * - 综合分 = 拼写（拼读）分 60% + 认读分 40%。
 */

export type ScoreOutcome = 'good' | 'hard' | 'again'
export type TypingModeName = 'follow' | 'self' | 'recall' | 'dictation'

export const SCORE_MAX = 99
export const SCORE_BASE = 60
export const DAILY_SCORE_MAX = 100

/** 认读分被拼读推算时的上限。 */
export const RECOGNIZE_FROM_TYPING_CAP = 85
export const WRITE_WEIGHT = 0.6
export const RECOGNIZE_WEIGHT = 0.4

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
  /** 本次连错开始时分数是否 >=90，决定连错 2 次还是 3 次判定忘记。 */
  wrongStreakHigh: boolean
}

export const EMPTY_WORD_SCORE_STATE: WordScoreState = {
  score: 0,
  scoreSuccesses: 0,
  wrongStreak: 0,
  wrongStreakHigh: false
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(SCORE_MAX, Math.round(value)))
}

/** 分数对应的展示标签。 */
export function scoreLabel(score: number): string {
  if (score >= 90) return '掌握'
  if (score >= 80) return '熟练'
  if (score >= 70) return '熟悉'
  if (score >= 60) return '了解'
  return '生疏'
}

/**
 * 应用一次按天结算的分数事件。
 * 入参不修改原对象，返回新的分数状态。
 */
export function applyScoreOutcome(state: WordScoreState, outcome: ScoreOutcome): WordScoreState {
  if (outcome === 'again') {
    const streakStartedHigh = state.wrongStreak > 0 ? state.wrongStreakHigh : state.score >= 90
    const wrongStreak = state.wrongStreak + 1
    const threshold = streakStartedHigh ? 3 : 2

    let score: number
    if (wrongStreak > threshold) {
      // 已经判定忘记后继续错：60 → 50 → 40...
      score = Math.max(0, state.score - 10)
    } else {
      // 单次失败惩罚：高分段按误触宽容只扣 5 分。
      score = Math.max(0, state.score - (state.score >= 90 ? 5 : 10))
      // 达到连错阈值：仍高于 60 的强制拉到 60；低于 60 保持自然下降。
      if (wrongStreak === threshold && score > SCORE_BASE) score = SCORE_BASE
    }

    return {
      score: clampScore(score),
      scoreSuccesses: state.scoreSuccesses,
      wrongStreak,
      wrongStreakHigh: streakStartedHigh
    }
  }

  const firstSuccess = state.scoreSuccesses === 0
  let gain: number
  if (firstSuccess) {
    // 第一次答对（无论之前错过多少次）直接建立 60 基础分。
    gain = Math.max(0, SCORE_BASE - state.score)
  } else if (state.score < 80) {
    gain = 10
  } else if (state.score < 85) {
    gain = 5
  } else {
    gain = 1
  }

  if (outcome === 'hard' && !firstSuccess) {
    // 改对：首次成功仍建立 60 基础分；之后高分段不再加分，其余增益减半（至少 1）。
    gain = state.score >= 90 ? 0 : Math.max(1, Math.ceil(gain / 2))
  }

  return {
    score: clampScore(state.score + gain),
    scoreSuccesses: state.scoreSuccesses + 1,
    wrongStreak: 0,
    wrongStreakHigh: false
  }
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

/** 拼读推算出的认读分：拼读满分 99 时封顶 85。 */
export function recognizeFromTypingScore(typingScore: number): number {
  if (typingScore <= 0) return 0
  return Math.min(
    RECOGNIZE_FROM_TYPING_CAP,
    Math.round((Math.min(typingScore, SCORE_MAX) / SCORE_MAX) * RECOGNIZE_FROM_TYPING_CAP)
  )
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
 * 合成一个词的综合分：
 * - 认读 = max(reading, listening, 拼读推算)；
 * - 拼写 = max(writing, 拼读综合)；
 * - 两项都有证据时 = 拼写 60% + 认读 40%，否则取有证据的一项。
 */
export function composeWordScore(parts: WordScoreParts): WordScoreBreakdown {
  const reading = parts.reading?.practiced ? parts.reading.score : null
  const listening = parts.listening?.practiced ? parts.listening.score : null
  const typingPracticed = !!parts.typing?.practiced
  const typing = typingPracticed ? typingCompositeScore(parts.typing) : null
  const typingRecognize = typing != null ? recognizeFromTypingScore(typing) : null

  const directRecognize = [reading, listening].filter((value): value is number => value != null)
  const recognize = Math.max(0, ...directRecognize, ...(typingRecognize != null ? [typingRecognize] : []))
  const recognizePracticed = directRecognize.length > 0 || typing != null

  const writing = parts.writing?.practiced ? parts.writing.score : null
  const writeCandidates = [writing, typing].filter((value): value is number => value != null)
  const write = Math.max(0, ...writeCandidates)
  const writePracticed = writeCandidates.length > 0

  let overall = 0
  if (recognizePracticed && writePracticed) {
    overall = Math.round(write * WRITE_WEIGHT + recognize * RECOGNIZE_WEIGHT)
  } else if (recognizePracticed) {
    overall = recognize
  } else if (writePracticed) {
    overall = write
  }

  return {
    recognize: clampScore(recognize),
    write: clampScore(write),
    overall: clampScore(overall),
    typing: clampScore(typing ?? 0),
    recognizePracticed,
    writePracticed
  }
}
