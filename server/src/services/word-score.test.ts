import { describe, expect, it } from 'vitest'
import {
  applyScoreOutcome,
  composeWordScore,
  EMPTY_WORD_SCORE_STATE,
  nextDailyScore,
  scoreLabel,
  typingCompositeScore,
  recalledInTyping,
  type WordScoreState
} from './word-score'

function state(overrides: Partial<WordScoreState>): WordScoreState {
  return { ...EMPTY_WORD_SCORE_STATE, ...overrides }
}

function applyAll(start: WordScoreState, outcomes: Array<'good' | 'hard' | 'again'>): WordScoreState {
  return outcomes.reduce((current, outcome) => applyScoreOutcome(current, outcome, 1), start)
}

describe('applyScoreOutcome - 答对', () => {
  it('第一次答对直接到 60，先错后对也是 60', () => {
    expect(applyScoreOutcome(EMPTY_WORD_SCORE_STATE, 'good', 1)).toEqual({ score: 60, scoreSuccesses: 1, wrongStreak: 0 })
    const afterWrong = applyScoreOutcome(EMPTY_WORD_SCORE_STATE, 'again', 1)
    expect(afterWrong.score).toBe(0)
    expect(applyScoreOutcome(afterWrong, 'hard', 1).score).toBe(60)
  })

  it('第一次成功按活动权重给地板：跟打 18、闪记 42、默写 60', () => {
    expect(applyScoreOutcome(EMPTY_WORD_SCORE_STATE, 'good', 1, 0.3).score).toBe(18)
    expect(applyScoreOutcome(EMPTY_WORD_SCORE_STATE, 'good', 1, 0.7).score).toBe(42)
    expect(applyScoreOutcome(EMPTY_WORD_SCORE_STATE, 'good', 1, 1).score).toBe(60)
  })

  it('之后按当天答对遍数给增益：1 遍 +10、2 遍 +12、3 遍 +14、4 遍以上 +16 封顶', () => {
    let current = applyScoreOutcome(EMPTY_WORD_SCORE_STATE, 'good', 1)
    expect(current.score).toBe(60)
    current = applyScoreOutcome(current, 'good', 2)
    expect(current.score).toBe(72)
    current = applyScoreOutcome(current, 'good', 3)
    expect(current.score).toBe(86)
    current = applyScoreOutcome(current, 'good', 4)
    expect(current.score).toBe(100)
    current = applyScoreOutcome(current, 'good', 10)
    expect(current.score).toBe(100)
  })

  it('增益封顶 100，答对不降分', () => {
    expect(applyScoreOutcome(state({ score: 97, scoreSuccesses: 5 }), 'good', 10).score).toBe(100)
    expect(applyScoreOutcome(state({ score: 89, scoreSuccesses: 6 }), 'good', 1).score).toBe(99)
  })

  it('Hard 只加 5（有错改对不如全程一次对）', () => {
    const wrong = applyScoreOutcome(state({ score: 92, scoreSuccesses: 10 }), 'again', 1)
    expect(applyScoreOutcome(wrong, 'hard', 1)).toMatchObject({ score: 87, wrongStreak: 0 })
  })

  it('活动权重作用于增益：跟打 +3、闪记 +7', () => {
    expect(applyScoreOutcome(state({ score: 60, scoreSuccesses: 1 }), 'good', 1, 0.3).score).toBe(63)
    expect(applyScoreOutcome(state({ score: 60, scoreSuccesses: 1 }), 'good', 1, 0.7).score).toBe(67)
  })

  it('同样的记忆状态，起点高的结果不会更低', () => {
    const after = (score: number) => applyScoreOutcome(state({ score, scoreSuccesses: 3 }), 'good', 1).score
    const results = Array.from({ length: 40 }, (_, i) => after(60 + i))
    results.forEach((value, i) => expect(value).toBeGreaterThanOrEqual(results[i - 1] ?? 0))
  })
})

describe('applyScoreOutcome - 答错', () => {
  it('错一次扣 10 分', () => {
    expect(applyScoreOutcome(state({ score: 92, scoreSuccesses: 10 }), 'again', 1)).toMatchObject({ score: 82, wrongStreak: 1 })
    expect(applyScoreOutcome(state({ score: 75, scoreSuccesses: 5 }), 'again', 1).score).toBe(65)
  })

  it('连续错两次拉回 60，之后继续往下扣', () => {
    let current = state({ score: 92, scoreSuccesses: 12 })
    const scores = [1, 2, 3].map(() => (current = applyScoreOutcome(current, 'again', 1)).score)
    expect(scores).toEqual([82, 60, 50])
  })

  it('已经低于 60 时连错继续下降', () => {
    expect(applyAll(state({ score: 55, scoreSuccesses: 4 }), ['again', 'again']).score).toBe(35)
  })

  it('错一次再对一次不会立刻回到原分', () => {
    const wrong = applyScoreOutcome(state({ score: 92, scoreSuccesses: 10 }), 'again', 1)
    expect(applyScoreOutcome(wrong, 'good', 1)).toMatchObject({ score: 92, wrongStreak: 0 })
  })
})

describe('nextDailyScore - 今日分', () => {
  it('当天第一次答对 60，之后每次 +10，上限 100', () => {
    let score = nextDailyScore(0, true, 0)
    expect(score).toBe(60)
    for (let i = 0; i < 10; i++) score = nextDailyScore(score, true, 1)
    expect(score).toBe(100)
  })

  it('先错后对：第一次答对仍给 60 分', () => {
    let score = nextDailyScore(0, false, 0)
    expect(score).toBe(0)
    score = nextDailyScore(score, true, 0)
    expect(score).toBe(60)
  })

  it('答错扣 10 分，最低 0', () => {
    expect(nextDailyScore(20, false, 1)).toBe(10)
    expect(nextDailyScore(10, false, 1)).toBe(0)
    expect(nextDailyScore(0, false, 0)).toBe(0)
  })
})

describe('分数标签', () => {
  it('按 60 / 70 / 80 / 90 分档', () => {
    expect(scoreLabel(59)).toBe('生疏')
    expect(scoreLabel(60)).toBe('了解')
    expect(scoreLabel(70)).toBe('熟悉')
    expect(scoreLabel(80)).toBe('熟练')
    expect(scoreLabel(90)).toBe('掌握')
    expect(scoreLabel(99)).toBe('掌握')
  })
})

describe('合成', () => {
  const total = (parts: Parameters<typeof composeWordScore>[0]) => composeWordScore(parts).overall
  const seen = (score: number) => ({ score, practiced: true })

  it('拼读综合峰值取各模式最大值（权重在结算时已应用，合成不再加权）', () => {
    expect(typingCompositeScore({ follow: 90 })).toBe(90)
    expect(typingCompositeScore({ self: 90 })).toBe(90)
    expect(typingCompositeScore({ recall: 90 })).toBe(90)
    expect(typingCompositeScore({ dictation: 90 })).toBe(90)
    expect(typingCompositeScore({ follow: 90, recall: 95 })).toBe(95)
  })

  it('词级峰值 = 认读 × 0.9 + 拼写 × 0.1', () => {
    expect(total({ reading: seen(60) })).toBe(54)
    expect(total({ reading: seen(90) })).toBe(81)
    expect(total({ reading: seen(60), typing: { dictation: 60, practiced: true } })).toBe(60)
    expect(total({ reading: seen(100), typing: { recall: 100, practiced: true } })).toBe(100)
    expect(total({ listening: seen(80), writing: seen(80) })).toBe(80)
    expect(total({})).toBe(0)
  })

  it('跟写只充拼写，不带动认读', () => {
    expect(composeWordScore({ typing: { follow: 60, practiced: true } })).toMatchObject({ recognize: 0, overall: 6 })
    expect(composeWordScore({ reading: seen(70), typing: { follow: 99, practiced: true } })).toMatchObject({ recognize: 70, overall: 73 })
  })

  it('拼错过、还没拼对的词不带出认读分', () => {
    expect(composeWordScore({ typing: { follow: 0, dictation: 0, practiced: true } })).toMatchObject({ recognize: 0, overall: 0, recognizePracticed: false })
  })

  it('只有默写、听写、闪记拼对才说明认得', () => {
    expect(recalledInTyping({ follow: { correct: 3 } })).toBe(false)
    expect(recalledInTyping({ dictation: { correct: 0 } })).toBe(false)
    for (const mode of ['self', 'recall', 'dictation']) expect(recalledInTyping({ [mode]: { correct: 1 } })).toBe(true)
  })

  it('认读满级的词再练任何拼读模式，总分只升不降', () => {
    const reading = seen(100)
    for (const mode of ['follow', 'self', 'recall', 'dictation'] as const) {
      for (const score of [0, 60, 99]) {
        expect(total({ reading, typing: { [mode]: score, practiced: true } })).toBeGreaterThanOrEqual(90)
      }
    }
  })
})
