import { describe, expect, it } from 'vitest'
import { loadVstPool, type VstPoolWord } from '../data/vocabulary/vst-pool'
import {
  VST_DONT_KNOW,
  VST_MAX_QUESTIONS,
  VST_MIN_QUESTIONS,
  VST_STOP_SD,
  VST_OPTION_COUNT,
  assembleQuestion,
  assessVocabulary,
  isEstimateDone,
  levelAt,
  openLevels,
  outcomeOf,
  pickDistractors,
  shuffled,
  toQuestionView,
  toRevealedQuestionView,
  vstLevels,
  type VstAnswerInput,
  type VstOutcome
} from './vst-logic'

/** seeded RNG（测试确定性）。 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const pw = (word: string, meaningZh: string, posClasses: string[]): VstPoolWord => ({
  word,
  meaningZh,
  posClasses,
  audio: null,
  textbook: null,
  theme: null,
  lists: []
})

const words = [
  ...[1, 2, 3, 4].map(i => pw(`n${i}`, `义-n${i}`, ['n'])),
  ...[1, 2, 3, 4].map(i => pw(`v${i}`, `义-v${i}`, ['v']))
]

describe('shuffled', () => {
  it('keeps the same multiset and is seed-deterministic', () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8]
    const a = shuffled(items, mulberry32(7))
    expect(a).toEqual(shuffled(items, mulberry32(7)))
    expect([...a].sort((x, y) => x - y)).toEqual(items)
    expect(items).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })
})

describe('pickDistractors', () => {
  it('distinct words and meanings, same pos class first', () => {
    const picked = pickDistractors(words, words[0], 3, mulberry32(1))
    expect(picked).toHaveLength(3)
    for (const d of picked) {
      expect(d.word).not.toBe(words[0].word)
      expect(d.posClasses).toContain('n')
    }
    expect(new Set(picked.map(d => d.meaningZh)).size).toBe(3)
  })

  it('falls back to any pos and skips words sharing the target meaning', () => {
    const list = [pw('a', '甲', ['n']), pw('a2', '甲', ['n']), ...words.slice(4)]
    const picked = pickDistractors(list, list[0], 3, mulberry32(2))
    expect(picked).toHaveLength(3)
    for (const d of picked) expect(d.posClasses).toContain('v')
  })
})

describe('question views', () => {
  const rnd = mulberry32(3)
  const question = assembleQuestion(
    { index: 0, band: 2, target: words[0], wordId: 'wid' },
    pickDistractors(words, words[0], VST_OPTION_COUNT - 1, rnd),
    rnd
  )

  it('builds 4 unique options with the correct one located', () => {
    expect(new Set(question.options).size).toBe(VST_OPTION_COUNT)
    expect(question.options[question.correctOption]).toBe(words[0].meaningZh)
  })

  it('hides the answer while testing and reveals meaning only in reports', () => {
    expect(toQuestionView(question)).not.toHaveProperty('correctOption')
    expect(toQuestionView(question)).not.toHaveProperty('meaningZh')
    expect(toRevealedQuestionView(question).meaningZh).toBe(words[0].meaningZh)
  })

  it('reads the outcome of a stored answer', () => {
    expect(outcomeOf({ optionIndex: VST_DONT_KNOW, isCorrect: false })).toBe('unknown')
    expect(outcomeOf({ optionIndex: 2, isCorrect: false })).toBe('wrong')
    expect(outcomeOf({ optionIndex: 2, isCorrect: true })).toBe('correct')
  })
})

describe('difficulty levels', () => {
  it('covers the whole pool without gaps, finer at the low end', () => {
    const levels = vstLevels(12517)
    expect(levels[0]).toEqual({ band: 1, from: 1, to: 500, size: 500 })
    expect(levels.reduce((sum, level) => sum + level.size, 0)).toBe(12517)
    levels.slice(1).forEach((level, i) => expect(level.from).toBe(levels[i].to + 1))
    expect(levelAt(12517, 0).band).toBe(1)
    expect(levelAt(12517, 499).band).toBe(1)
    expect(levelAt(12517, 500).band).toBe(2)
    expect(levelAt(12517, 12516).band).toBe(levels.length)
  })
})

describe('下一题出在哪层', () => {
  const total = 12000

  /** 按服务端给的层依次作答，返回每题所在层号。 */
  function probe(questions: number, outcomeAt: (band: number) => VstOutcome): number[] {
    const answers: VstAnswerInput[] = []
    const bands: number[] = []
    for (let i = 0; i < questions; i++) {
      const level = assessVocabulary(total, answers).nextLevel
      bands.push(level.band)
      answers.push({ position: level.from - 1 + i, outcome: outcomeAt(level.band) })
    }
    return bands
  }

  it('开头连续两层全不会就停止往难处出题', () => {
    const bands = probe(20, () => 'unknown')
    expect(bands.slice(0, 2)).toEqual([1, 2])
    expect(Math.max(...bands)).toBe(2)
  })

  it('还答得对就继续往难处试探', () => {
    const bands = probe(14, () => 'correct')
    expect(bands).toEqual(vstLevels(total).map(level => level.band))
  })
})

describe('openLevels', () => {
  const levels = vstLevels(12000)

  it('不出比当前估计高 5000 词以上的层', () => {
    const share = levels.map(level => (level.from - 1 < 4000 ? 0.9 : 0.1))
    // 估计 = 4000×0.9 + 8000×0.1 = 4400，可出到起点低于 9400 的层
    const open = openLevels(levels, levels.map(() => 0), share)
    expect(open).toEqual(levels.map(level => level.from - 1 < 9400))
  })

  it('探测深度可以通过选项覆盖', () => {
    const share = levels.map(level => (level.from - 1 < 4000 ? 0.9 : 0.1))
    const open = openLevels(levels, levels.map(() => 0), share, 1800)
    expect(open).toEqual(levels.map(level => level.from - 1 < 6200))
  })
})

describe('isEstimateDone', () => {
  it('asks at least the minimum, then stops once precise enough or at the cap', () => {
    expect(isEstimateDone(VST_MIN_QUESTIONS - 1, 0)).toBe(false)
    expect(isEstimateDone(VST_MIN_QUESTIONS, VST_STOP_SD)).toBe(true)
    expect(isEstimateDone(VST_MIN_QUESTIONS, VST_STOP_SD + 1)).toBe(false)
    expect(isEstimateDone(VST_MAX_QUESTIONS, 9999)).toBe(true)
  })
})

describe('热启动', () => {
  const total = 12000

  it('startBand：从指定层开始试探，不再从第一层问起', () => {
    const state = assessVocabulary(total, [], { startBand: 4 })
    expect(state.nextLevel.band).toBe(4)
  })

  it('midPrior：上次成绩的弱先验会温和地引导估计', () => {
    // 作答集中在 0–900 全对、3000–3900 全不认识 → 估计约 1500–2000
    const answers: VstAnswerInput[] = [
      ...[0, 300, 600, 900].map(position => ({ position, outcome: 'correct' as const })),
      ...[3000, 3300, 3600, 3900].map(position => ({ position, outcome: 'unknown' as const }))
    ]
    const plain = assessVocabulary(total, answers).radar.score
    const warm = assessVocabulary(total, answers, { midPrior: { mean: 6000, sd: 800 } }).radar.score
    // 弱先验把估计往上拉，但远不至于拉到 6000（作答证据仍占主导）
    expect(warm).toBeGreaterThan(plain)
    expect(warm).toBeLessThan(6000)
  })
})
const knows = (position: number, mid: number) => 1 / (1 + Math.exp((position - mid) / 800))

/** 找出认识中点，使模拟学生期望认识的词数正好是 vocabulary。 */
function midpointFor(total: number, vocabulary: number): number {
  let low = -20_000
  let high = total + 20_000
  for (let step = 0; step < 40; step++) {
    const mid = (low + high) / 2
    let count = 0
    for (let p = 0; p < total; p++) count += knows(p, mid)
    if (count < vocabulary) low = mid
    else high = mid
  }
  return low
}

/**
 * 模拟学生走完整场测试：认识第 p 个词的概率随难度平滑下降，期望认识词数＝vocabulary。
 * guessRate：不会时去猜的概率（否则点「不认识」）。
 */
async function simulate(vocabulary: number, guessRate: number, seed: number) {
  // 计算是同步的，场与场之间让出事件循环，避免测试进程通信超时。
  await new Promise(resolve => setImmediate(resolve))
  const total = loadVstPool().words.length
  const rnd = mulberry32(seed)
  const midpoint = midpointFor(total, vocabulary)
  const used = new Set<number>()
  const answers: VstAnswerInput[] = []
  let state = assessVocabulary(total, answers)
  while (!isEstimateDone(answers.length, state.sd)) {
    const level = state.nextLevel
    let position: number
    do position = level.from - 1 + Math.floor(rnd() * level.size)
    while (used.has(position))
    used.add(position)
    let outcome: VstOutcome
    if (rnd() < knows(position, midpoint)) outcome = rnd() < 0.95 ? 'correct' : 'wrong'
    else if (rnd() < guessRate) outcome = rnd() < 0.3 ? 'correct' : 'wrong'
    else outcome = 'unknown'
    answers.push({ position, outcome })
    state = assessVocabulary(total, answers)
  }
  return { score: state.radar.score, positions: answers.map(a => a.position) }
}

describe('估词汇量', () => {
  const total = loadVstPool().words.length

  it('没有作答记 0；全部不认识接近 0；全部答对接近题库总量', () => {
    expect(assessVocabulary(total, []).radar.score).toBe(0)
    const answers = (outcome: VstOutcome) =>
      Array.from({ length: 100 }, (_, i) => ({ position: Math.floor((i * total) / 100), outcome }))
    expect(assessVocabulary(total, answers('unknown')).radar.score).toBeLessThan(300)
    expect(assessVocabulary(total, answers('correct')).radar.score).toBeGreaterThan(total - 500)
  })

  it('一道蒙对的难词几乎不抬高分数', () => {
    const answers: VstAnswerInput[] = Array.from({ length: 40 }, (_, i) => ({
      position: i * 300,
      outcome: i * 300 < 1000 ? 'correct' : 'unknown'
    }))
    const before = assessVocabulary(total, answers).radar.score
    const after = assessVocabulary(total, [...answers, { position: 11000, outcome: 'correct' }]).radar.score
    expect(after - before).toBeLessThan(200)
  })

  it.each([300, 1000, 3000, 6000, 10000])(
    '实际 %i 词：普通测试的中位数误差 500 以内，单次误差基本在 1000 内',
    async vocabulary => {
      const scores: number[] = []
      for (let i = 0; i < 10; i++) scores.push((await simulate(vocabulary, i % 2 ? 0.9 : 0.1, vocabulary + i)).score)
      scores.sort((a, b) => a - b)
      expect(Math.abs(scores[5] - vocabulary)).toBeLessThanOrEqual(500)
      expect(scores.filter(s => Math.abs(s - vocabulary) <= 1000).length).toBeGreaterThanOrEqual(9)
    },
    60_000
  )

  it.each([4000, 5600])(
    '实际 %i 词：题目集中在分界处，超出水平 2400 名以上的题很少',
    async vocabulary => {
      const beyond: number[] = []
      // 不会就点「不认识」的学生，单场也不能出很多超出水平的题；爱蒙的可能蒙对几道，只看平均
      const honest: number[] = []
      for (let i = 0; i < 10; i++) {
        const { positions } = await simulate(vocabulary, i % 2 ? 0.6 : 0.1, 900 + vocabulary + i)
        expect(positions.length).toBeLessThanOrEqual(80)
        beyond.push(positions.filter(p => p >= vocabulary + 2400).length)
        if (i % 2 === 0) honest.push(beyond[i])
      }
      expect(beyond.reduce((sum, n) => sum + n, 0) / beyond.length).toBeLessThanOrEqual(10)
      expect(Math.max(...honest)).toBeLessThanOrEqual(8)
    },
    60_000
  )

  it('认对一批难词的学生比一个没认对的分数高', () => {
    const base: VstAnswerInput[] = Array.from({ length: 60 }, (_, i) => ({
      position: i * 200,
      outcome: i * 200 < 3000 ? 'correct' : 'unknown'
    }))
    // 同样的作答，6000 名以后有 5 道也认识（兴趣领域的难词）
    const withTopic = base.map((a, i) => (i >= 30 && i % 6 === 0 ? { ...a, outcome: 'correct' as const } : a))
    const gain = assessVocabulary(total, withTopic).radar.score - assessVocabulary(total, base).radar.score
    expect(gain).toBeGreaterThan(300)
  })

  // 从不点「不认识」是最难估的情况：100 次模拟里仍有约一成会到 2000 以上。
  it('只认识 1000 词又一直瞎猜的学生，大多测不到 2000', async () => {
    const scores: number[] = []
    for (let i = 0; i < 10; i++) scores.push((await simulate(1000, 1, 500 + i)).score)
    scores.sort((a, b) => a - b)
    expect(scores[5]).toBeLessThan(2000)
    expect(scores.filter(s => s >= 2000).length).toBeLessThanOrEqual(2)
  }, 60_000)
})
