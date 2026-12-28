import { describe, expect, it } from 'vitest'
import {
  applyScoreOutcome,
  composeWordScore,
  EMPTY_WORD_SCORE_STATE,
  nextDailyScore,
  scoreFromStability,
  scoreLabel,
  typingCompositeScore,
  laneMax,
  recalledInTyping,
  RECOGNIZE_MAX,
  spellingBonus,
  type WordScoreState
} from './word-score'

function state(overrides: Partial<WordScoreState>): WordScoreState {
  return { ...EMPTY_WORD_SCORE_STATE, ...overrides }
}

function applyAll(start: WordScoreState, outcomes: Array<'good' | 'hard' | 'again'>): WordScoreState {
  return outcomes.reduce((current, outcome) => applyScoreOutcome(current, outcome, 2), start)
}

describe('scoreFromStability - 分数代表能记多久', () => {
  it('稳定期越长分数越高：约一周 70、一个月 80、三个月 90', () => {
    expect([2.3, 7.3, 26, 90].map(scoreFromStability)).toEqual([60, 70, 80, 90])
    expect(scoreFromStability(3650)).toBe(99)
    expect(scoreFromStability(0)).toBe(0)
  })
})

describe('applyScoreOutcome - 答对', () => {
  it('第一次答对直接到 60，先错后对也是 60', () => {
    expect(applyScoreOutcome(EMPTY_WORD_SCORE_STATE, 'good', 0.2)).toEqual({ score: 60, scoreSuccesses: 1, wrongStreak: 0 })
    const afterWrong = applyScoreOutcome(EMPTY_WORD_SCORE_STATE, 'again', 0.2)
    expect(afterWrong.score).toBe(0)
    expect(applyScoreOutcome(afterWrong, 'hard', 2).score).toBe(60)
  })

  it('之后按记忆稳定期给分，一天最多涨 10', () => {
    let current = applyScoreOutcome(EMPTY_WORD_SCORE_STATE, 'good', 2.3)
    const scores = [current.score]
    for (const stability of [7.3, 31.7, 111.8, 361]) {
      current = applyScoreOutcome(current, 'good', stability)
      scores.push(current.score)
    }
    expect(scores).toEqual([60, 70, 80, 90, 99])
  })

  it('稳定期一下子变很长时，仍然一天最多涨 10', () => {
    expect(applyScoreOutcome(state({ score: 60, scoreSuccesses: 1 }), 'good', 300).score).toBe(70)
  })

  it('答对不会让分数下降', () => {
    expect(applyScoreOutcome(state({ score: 89, scoreSuccesses: 6 }), 'good', 6).score).toBe(89)
  })

  it('同样的记忆状态，起点高的结果不会更低', () => {
    const after = (score: number) => applyScoreOutcome(state({ score, scoreSuccesses: 3 }), 'good', 40).score
    const results = Array.from({ length: 40 }, (_, i) => after(60 + i))
    results.forEach((value, i) => expect(value).toBeGreaterThanOrEqual(results[i - 1] ?? 0))
  })
})

describe('applyScoreOutcome - 答错', () => {
  it('错一次扣 10 分', () => {
    expect(applyScoreOutcome(state({ score: 92, scoreSuccesses: 10 }), 'again', 4)).toMatchObject({ score: 82, wrongStreak: 1 })
    expect(applyScoreOutcome(state({ score: 75, scoreSuccesses: 5 }), 'again', 4).score).toBe(65)
  })

  it('连续错两次拉回 60，之后继续往下扣', () => {
    let current = state({ score: 92, scoreSuccesses: 12 })
    const scores = [1, 2, 3].map(() => (current = applyScoreOutcome(current, 'again', 2)).score)
    expect(scores).toEqual([82, 60, 50])
  })

  it('已经低于 60 时连错继续下降', () => {
    expect(applyAll(state({ score: 55, scoreSuccesses: 4 }), ['again', 'again']).score).toBe(35)
  })

  it('错一次再对一次不会立刻回到原分', () => {
    const wrong = applyScoreOutcome(state({ score: 92, scoreSuccesses: 10 }), 'again', 4)
    expect(applyScoreOutcome(wrong, 'good', 6)).toMatchObject({ score: 82, wrongStreak: 0 })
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

describe('认读封顶 90', () => {
  it('认读和拼写用各自的上限', () => {
    expect([laneMax('reading'), laneMax('listening'), laneMax('writing'), laneMax('dictation')]).toEqual([90, 90, 99, 99])
  })

  it('认读练得再久也停在 90，答错从 90 往下扣', () => {
    const top = applyScoreOutcome(state({ score: 85, scoreSuccesses: 4 }), 'good', 3650, RECOGNIZE_MAX)
    expect(top.score).toBe(90)
    expect(applyScoreOutcome(top, 'again', 4, RECOGNIZE_MAX).score).toBe(80)
    expect(applyScoreOutcome(state({ score: 99, scoreSuccesses: 9 }), 'again', 4, RECOGNIZE_MAX).score).toBe(80)
  })
})

describe('拼读分与总分', () => {
  const total = (parts: Parameters<typeof composeWordScore>[0]) => composeWordScore(parts).overall
  const seen = (score: number) => ({ score, practiced: true })

  it('跟写权重 0.3、自测 0.7、默写/听写 1.0', () => {
    expect(typingCompositeScore({ follow: 90 })).toBe(27)
    expect(typingCompositeScore({ self: 90 })).toBe(63)
    expect(typingCompositeScore({ recall: 90 })).toBe(90)
    expect(typingCompositeScore({ dictation: 90 })).toBe(90)
    expect(typingCompositeScore({ follow: 90, recall: 95 })).toBe(95)
  })

  it('总分 = 认读分（最高 90）+ 拼写加分（最高 10）', () => {
    expect([0, 60, 80, 99].map(spellingBonus)).toEqual([0, 6, 8, 10])
    expect(total({ reading: seen(60) })).toBe(60)
    expect(total({ reading: seen(90) })).toBe(90)
    expect(total({ reading: seen(60), typing: { dictation: 60, practiced: true } })).toBe(66)
    expect(total({ reading: seen(90), typing: { recall: 99, practiced: true } })).toBe(100)
    expect(total({ listening: seen(80), writing: seen(80) })).toBe(88)
    expect(total({})).toBe(0)
  })

  it('跟写是照着打，认读最多带到 40', () => {
    expect(composeWordScore({ typing: { follow: 60, practiced: true } })).toMatchObject({ recognize: 40, overall: 42 })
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

  it('认读 90 的词再练任何拼读模式，总分只升不降', () => {
    const reading = seen(90)
    for (const mode of ['follow', 'self', 'recall', 'dictation'] as const) {
      for (const score of [0, 60, 99]) {
        expect(total({ reading, typing: { [mode]: score, practiced: true } })).toBeGreaterThanOrEqual(90)
      }
    }
  })
})
