import { describe, expect, it } from 'vitest'
import {
  applyScoreOutcome,
  composeWordScore,
  EMPTY_WORD_SCORE_STATE,
  nextDailyScore,
  recognizeFromTypingScore,
  scoreLabel,
  typingCompositeScore,
  type WordScoreState
} from './word-score'

function state(overrides: Partial<WordScoreState>): WordScoreState {
  return { ...EMPTY_WORD_SCORE_STATE, ...overrides }
}

function applyAll(start: WordScoreState, outcomes: Array<'good' | 'hard' | 'again'>): WordScoreState {
  return outcomes.reduce((current, outcome) => applyScoreOutcome(current, outcome), start)
}

describe('applyScoreOutcome - 上升轨迹', () => {
  it('第一次答对直接到 60', () => {
    expect(applyScoreOutcome(EMPTY_WORD_SCORE_STATE, 'good')).toMatchObject({
      score: 60,
      scoreSuccesses: 1,
      wrongStreak: 0
    })
  })

  it('按 60 → 70 → 80 → 85 → 86 的节奏增长', () => {
    const first = applyScoreOutcome(EMPTY_WORD_SCORE_STATE, 'good')
    const second = applyScoreOutcome(first, 'good')
    const third = applyScoreOutcome(second, 'good')
    const fourth = applyScoreOutcome(third, 'good')
    const fifth = applyScoreOutcome(fourth, 'good')

    expect([first.score, second.score, third.score, fourth.score, fifth.score])
      .toEqual([60, 70, 80, 85, 86])
  })

  it('无限接近 100，但上限是 99', () => {
    let current = state({ score: 90, scoreSuccesses: 10 })
    for (let i = 0; i < 30; i++) current = applyScoreOutcome(current, 'good')
    expect(current.score).toBe(99)
  })

  it('第一次答对即使是改对（Hard）也建立 60 基础分', () => {
    expect(applyScoreOutcome(EMPTY_WORD_SCORE_STATE, 'hard').score).toBe(60)
    const afterWrong = applyScoreOutcome(EMPTY_WORD_SCORE_STATE, 'again')
    expect(applyScoreOutcome(afterWrong, 'hard').score).toBe(60)
  })

  it('改对（Hard）增益减半，90 分以上不再加分', () => {
    expect(applyScoreOutcome(state({ score: 60, scoreSuccesses: 1 }), 'hard').score).toBe(65)
    expect(applyScoreOutcome(state({ score: 80, scoreSuccesses: 5 }), 'hard').score).toBe(83)
    expect(applyScoreOutcome(state({ score: 85, scoreSuccesses: 8 }), 'hard').score).toBe(86)
    expect(applyScoreOutcome(state({ score: 90, scoreSuccesses: 10 }), 'hard').score).toBe(90)
  })
})

describe('applyScoreOutcome - 错误与遗忘判定', () => {
  it('90 分以上单次答错只扣 5 分（误触宽容）', () => {
    expect(applyScoreOutcome(state({ score: 92, scoreSuccesses: 10 }), 'again').score).toBe(87)
    expect(applyScoreOutcome(state({ score: 90, scoreSuccesses: 10 }), 'again').score).toBe(85)
  })

  it('90 分以下单次答错扣 10 分', () => {
    expect(applyScoreOutcome(state({ score: 75, scoreSuccesses: 5 }), 'again').score).toBe(65)
  })

  it('低分段连错 2 次判定忘记，高于 60 的拉到 60', () => {
    const once = applyScoreOutcome(state({ score: 89, scoreSuccesses: 8 }), 'again')
    expect(once.score).toBe(79)

    const twice = applyScoreOutcome(once, 'again')
    expect(twice.score).toBe(60)

    const third = applyScoreOutcome(twice, 'again')
    expect(third.score).toBe(50)
  })

  it('高分段连错 3 次才判定忘记', () => {
    let current = state({ score: 92, scoreSuccesses: 12 })
    current = applyScoreOutcome(current, 'again')
    expect(current).toMatchObject({ score: 87, wrongStreak: 1, wrongStreakHigh: true })

    current = applyScoreOutcome(current, 'again')
    expect(current).toMatchObject({ score: 77, wrongStreak: 2 })

    current = applyScoreOutcome(current, 'again')
    expect(current).toMatchObject({ score: 60, wrongStreak: 3 })

    current = applyScoreOutcome(current, 'again')
    expect(current.score).toBe(50)
  })

  it('已经低于 60 时，连错继续下降而不是回到 60', () => {
    const current = applyAll(state({ score: 55, scoreSuccesses: 4 }), ['again', 'again'])
    expect(current.score).toBe(35)
  })

  it('答对后连错计数清零，下一次连错按当前分数重新判定', () => {
    let current = state({ score: 92, scoreSuccesses: 12 })
    current = applyScoreOutcome(current, 'again')
    current = applyScoreOutcome(current, 'good')
    // 87 分已在高分段，答对恢复 +1。
    expect(current).toMatchObject({ score: 88, wrongStreak: 0, wrongStreakHigh: false })

    current = applyScoreOutcome(current, 'again')
    // 88 < 90，新一轮连错按低分段规则（连错 2 次判定忘记）。
    expect(current).toMatchObject({ wrongStreak: 1, wrongStreakHigh: false })
  })

  it('先错后第一次答对仍建立 60 基础分', () => {
    const afterWrong = applyScoreOutcome(EMPTY_WORD_SCORE_STATE, 'again')
    expect(afterWrong.score).toBe(0)
    expect(applyScoreOutcome(afterWrong, 'good').score).toBe(60)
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

describe('拼读分与综合分', () => {
  it('跟写权重 0.3、自测 0.7、默写/听写 1.0', () => {
    expect(typingCompositeScore({ follow: 90 })).toBe(27)
    expect(typingCompositeScore({ self: 90 })).toBe(63)
    expect(typingCompositeScore({ recall: 90 })).toBe(90)
    expect(typingCompositeScore({ dictation: 90 })).toBe(90)
    expect(typingCompositeScore({ follow: 90, recall: 95 })).toBe(95)
  })

  it('拼读推算认读的封顶是 85', () => {
    expect(recognizeFromTypingScore(0)).toBe(0)
    expect(recognizeFromTypingScore(60)).toBe(52)
    expect(recognizeFromTypingScore(99)).toBe(85)
    expect(recognizeFromTypingScore(120)).toBe(85)
  })

  it('认读不能被认读或拼读以外的东西带动拼读', () => {
    const breakdown = composeWordScore({
      reading: { score: 99, practiced: true },
      listening: { score: 90, practiced: true },
      typing: { recall: 0, follow: 0, self: 0, dictation: 0, practiced: false }
    })
    expect(breakdown.typing).toBe(0)
    expect(breakdown.writePracticed).toBe(false)
    expect(breakdown.overall).toBe(Math.round(99 * 0.4))
  })

  it('拼读可以带动认读，综合分按 60% 拼写 + 40% 认读', () => {
    const breakdown = composeWordScore({
      typing: { recall: 99, practiced: true }
    })
    expect(breakdown.typing).toBe(99)
    expect(breakdown.recognize).toBe(85)
    expect(breakdown.overall).toBe(Math.round(99 * 0.6 + 85 * 0.4))
  })

  it('固定按拼写 60% + 认读 40% 合成，没练的一项按 0', () => {
    expect(composeWordScore({
      reading: { score: 90, practiced: true },
      typing: { dictation: 80, practiced: true }
    }).overall).toBe(Math.round(80 * 0.6 + 90 * 0.4))

    expect(composeWordScore({
      reading: { score: 70, practiced: true }
    }).overall).toBe(28)

    expect(composeWordScore({
      writing: { score: 90, practiced: true }
    }).overall).toBe(54)

    expect(composeWordScore({
      typing: { recall: 85, practiced: true }
    }).overall).toBe(Math.round(85 * 0.6 + recognizeFromTypingScore(85) * 0.4))

    expect(composeWordScore({}).overall).toBe(0)
  })

  it('认读 90 的词再练任何拼读模式，综合分只升不降', () => {
    const reading = { score: 90, practiced: true }
    const before = composeWordScore({ reading }).overall
    expect(before).toBe(36)

    for (const mode of ['follow', 'self', 'recall', 'dictation'] as const) {
      for (const score of [0, 60, 99]) {
        const after = composeWordScore({ reading, typing: { [mode]: score, practiced: true } }).overall
        expect(after).toBeGreaterThanOrEqual(before)
      }
    }
    expect(composeWordScore({ reading, typing: { follow: 60, practiced: true } }).overall).toBe(47)
    expect(composeWordScore({ reading, typing: { dictation: 60, practiced: true } }).overall).toBe(72)
  })

  it('拼读满分也不能把认读推到 90', () => {
    const breakdown = composeWordScore({
      listening: { score: 90, practiced: true },
      typing: { recall: 99, practiced: true }
    })
    expect(breakdown.recognize).toBe(90)
    expect(breakdown.overall).toBe(Math.round(99 * 0.6 + 90 * 0.4))
  })
})
