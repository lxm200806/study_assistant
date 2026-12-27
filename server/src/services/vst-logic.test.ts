import { describe, expect, it } from 'vitest'
import type { VstBand, VstPool, VstPoolWord } from '../data/vocabulary/vst-pool'
import {
  VST_OPTION_COUNT,
  assembleQuestion,
  estimateRadar,
  nextCatBand,
  pickDistractors,
  shuffled,
  toQuestionView,
  toRevealedQuestionView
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

function pw(word: string, meaningZh: string, posClasses: string[]): VstPoolWord {
  return { word, meaningZh, posClasses, audio: null }
}

/**
 * 合成池：band1/2/4/5 各 4n+4v；band3 只有 1n+7v（测同词性兜底）；
 * band4 另含一个与目标同释义的词（测释义去重）。
 * bandSizes 独立设值（估分分母与词数解耦）。
 */
function makePool(): VstPool {
  const words: Record<VstBand, VstPoolWord[]> = { 1: [], 2: [], 3: [], 4: [], 5: [] }
  for (const band of [1, 2, 4, 5] as VstBand[]) {
    for (let i = 1; i <= 4; i++) {
      words[band].push(pw(`b${band}n${i}`, `义-b${band}n${i}`, ['n']))
      words[band].push(pw(`b${band}v${i}`, `义-b${band}v${i}`, ['v']))
    }
  }
  words[3].push(pw('b3n1', '义-b3n1', ['n']))
  for (let i = 1; i <= 7; i++) words[3].push(pw(`b3v${i}`, `义-b3v${i}`, ['v']))
  return {
    bandSizes: { 1: 100, 2: 200, 3: 300, 4: 400, 5: 500 },
    words
  }
}

const pool = makePool()
const rnd = mulberry32(42)

describe('shuffled', () => {
  it('keeps the same multiset and is seed-deterministic', () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8]
    const a = shuffled(items, mulberry32(7))
    const b = shuffled(items, mulberry32(7))
    expect(a).toEqual(b)
    expect([...a].sort((x, y) => x - y)).toEqual(items)
    expect(shuffled(items, mulberry32(99))).not.toEqual(a)
    expect(items).toEqual([1, 2, 3, 4, 5, 6, 7, 8]) // 不改原数组
  })
})

describe('pickDistractors', () => {
  it('same band, distinct words and meanings', () => {
    const target = pool.words[1][0]
    const picked = pickDistractors(pool, 1, target, 3, rnd)
    expect(picked).toHaveLength(3)
    for (const d of picked) {
      expect(pool.words[1].some(w => w.word === d.word)).toBe(true)
      expect(d.word).not.toBe(target.word)
      expect(d.meaningZh).not.toBe(target.meaningZh)
    }
    const meanings = picked.map(d => d.meaningZh)
    expect(new Set(meanings).size).toBe(3)
  })

  it('prefers the same pos class', () => {
    const target = pool.words[1][0] // b1n1，类 n
    const picked = pickDistractors(pool, 1, target, 3, rnd)
    for (const d of picked) expect(d.posClasses).toContain('n')
  })

  it('falls back to any pos in band when same class is short', () => {
    const target = pool.words[3][0] // b3n1，band3 唯一 n
    const picked = pickDistractors(pool, 3, target, 3, rnd)
    expect(picked).toHaveLength(3)
    for (const d of picked) expect(d.posClasses).toContain('v')
  })

  it('excludes words sharing the target meaning', () => {
    // band4 加入与 b4n1 同释义的词
    pool.words[4].push(pw('b4n1-dup', '义-b4n1', ['n']))
    const target = pool.words[4][0]
    const picked = pickDistractors(pool, 4, target, 3, rnd)
    expect(picked).toHaveLength(3)
    for (const d of picked) expect(d.word).not.toBe('b4n1-dup')
    pool.words[4] = pool.words[4].filter(w => w.word !== 'b4n1-dup')
  })
})

describe('assembleQuestion / toQuestionView', () => {
  it('builds 4 unique options with the correct one located', () => {
    const target = pool.words[2][0]
    const distractors = pickDistractors(pool, 2, target, VST_OPTION_COUNT - 1, rnd)
    const q = assembleQuestion({ index: 3, band: 2, target, wordId: 'wid-2' }, distractors, rnd)
    expect(q.index).toBe(3)
    expect(q.band).toBe(2)
    expect(q.word).toBe(target.word)
    expect(q.wordId).toBe('wid-2')
    expect(q.options).toHaveLength(VST_OPTION_COUNT)
    expect(q.options).toContain(target.meaningZh)
    expect(q.options[q.correctOption]).toBe(target.meaningZh)
    expect(new Set(q.options).size).toBe(VST_OPTION_COUNT)
  })

  it('view drops correctOption and meaningZh, keeps the rest', () => {
    const target = pool.words[5][0]
    const distractors = pickDistractors(pool, 5, target, 3, rnd)
    const q = assembleQuestion({ index: 0, band: 5, target, wordId: 'wid-5' }, distractors, rnd)
    const view = toQuestionView(q)
    expect(view).not.toHaveProperty('correctOption')
    expect(view).not.toHaveProperty('meaningZh')
    expect(view.word).toBe(q.word)
    expect(view.options).toEqual(q.options)
    expect(view.wordId).toBe('wid-5')
    expect(view.audio).toBeNull()
  })

  it('revealed view adds meaningZh for completed reports only', () => {
    const target = pool.words[5][0]
    const distractors = pickDistractors(pool, 5, target, 3, rnd)
    const q = assembleQuestion({ index: 0, band: 5, target, wordId: 'wid-5' }, distractors, rnd)
    const view = toRevealedQuestionView(q)
    expect(view).not.toHaveProperty('correctOption')
    expect(view.meaningZh).toBe(q.meaningZh)
  })
})

describe('nextCatBand', () => {
  it('up on correct (cap 5), down on wrong (floor 1)', () => {
    expect(nextCatBand(3, true)).toBe(4)
    expect(nextCatBand(4, true)).toBe(5)
    expect(nextCatBand(5, true)).toBe(5)
    expect(nextCatBand(3, false)).toBe(2)
    expect(nextCatBand(2, false)).toBe(1)
    expect(nextCatBand(1, false)).toBe(1)
  })
})

describe('estimateRadar', () => {
  const inputs = (band: VstBand, asked: number, correct: number) =>
    Array.from({ length: asked }, (_, i) => ({ band, isCorrect: i < correct }))

  it('empty answers → score 0', () => {
    const radar = estimateRadar(pool, [])
    expect(radar.score).toBe(0)
    expect(radar.bands).toHaveLength(5)
    for (const b of radar.bands) {
      expect(b.asked).toBe(0)
      expect(b.acc).toBe(0)
      expect(b.contribution).toBe(0)
    }
  })

  it('classic all-correct: Laplace 8.5/9 per band', () => {
    const answers = [
      ...inputs(1, 8, 8),
      ...inputs(2, 8, 8),
      ...inputs(3, 8, 8),
      ...inputs(4, 8, 8),
      ...inputs(5, 8, 8)
    ]
    const radar = estimateRadar(pool, answers)
    expect(radar.bands[0].acc).toBe(0.9444)
    // round(100×.9444)+round(200×.9444)+round(300×.9444)+round(400×.9444)+round(500×.9444)
    expect(radar.bands.map(b => b.contribution)).toEqual([94, 189, 283, 378, 472])
    expect(radar.score).toBe(1416)
  })

  it('classic all-wrong: 0.5/9 per band', () => {
    const answers = [
      ...inputs(1, 8, 0),
      ...inputs(2, 8, 0),
      ...inputs(3, 8, 0),
      ...inputs(4, 8, 0),
      ...inputs(5, 8, 0)
    ]
    const radar = estimateRadar(pool, answers)
    expect(radar.bands[0].acc).toBe(0.0556)
    expect(radar.bands.map(b => b.contribution)).toEqual([6, 11, 17, 22, 28])
    expect(radar.score).toBe(84)
  })

  it('CAT stopped at band 2–3: band1 → 1.0, bands 4/5 → 0', () => {
    const answers = [...inputs(3, 2, 1), ...inputs(2, 2, 1)]
    const radar = estimateRadar(pool, answers)
    const byBand = Object.fromEntries(radar.bands.map(b => [b.band, b]))
    expect(byBand[1].acc).toBe(1)
    expect(byBand[1].contribution).toBe(100)
    expect(byBand[2].acc).toBe(0.5)
    expect(byBand[3].acc).toBe(0.5)
    expect(byBand[4].acc).toBe(0)
    expect(byBand[5].acc).toBe(0)
    expect(radar.score).toBe(100 + 100 + 150)
  })
})