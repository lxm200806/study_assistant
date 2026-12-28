import { describe, expect, it } from 'vitest'
import { loadVstPool, VST_THEMES } from '../data/vocabulary/vst-pool'
import { VST_THEME_MIN_QUESTIONS, VST_THEME_QUESTIONS, buildDeepReport, nextThemeSlot } from './vst-deep'
import { assessVocabulary, isEstimateDone, type VstAnswerInput } from './vst-logic'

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

const pool = loadVstPool()

/** 学生认识前约 vocabulary 个词；shift 为正的主题词等于简单了这么多名次。 */
function takeDeepTest(vocabulary: number, shift: Record<string, number>, seed: number) {
  const rnd = mulberry32(seed)
  const knows = (position: number) => {
    const theme = pool.words[position].theme
    return rnd() < 1 / (1 + Math.exp((position - ((theme && shift[theme]) || 0) - vocabulary) / 600))
  }
  const answers: VstAnswerInput[] = []
  const themed: { theme: string; position: number }[] = []
  const used = new Set<string>()
  const answer = (position: number) => {
    used.add(pool.words[position].word)
    answers.push({ position, outcome: knows(position) ? 'correct' : 'unknown' })
  }

  let state = assessVocabulary(pool.words.length, answers)
  while (!isEstimateDone(answers.length, state.sd)) {
    const level = state.nextLevel
    let position: number
    do position = level.from - 1 + Math.floor(rnd() * level.size)
    while (used.has(pool.words[position].word))
    answer(position)
    state = assessVocabulary(pool.words.length, answers)
  }
  for (;;) {
    const slot = nextThemeSlot(pool, answers, themed, used)
    if (!slot) break
    const candidates: number[] = []
    for (let p = slot.level.from - 1; p < slot.level.to; p++) {
      if (pool.words[p].theme === slot.theme && !used.has(pool.words[p].word)) candidates.push(p)
    }
    const position = candidates[Math.floor(rnd() * candidates.length)]
    themed.push({ theme: slot.theme, position })
    answer(position)
  }
  return { themed, report: buildDeepReport(pool, answers) }
}

describe('深度测试', () => {
  const result = takeDeepTest(4000, { science: 2000, mind: -2000 }, 11)

  it('每个主题问 8–20 题，区间已够紧的主题提前收尾，题目集中在会与不会之间', () => {
    expect(result.themed.length).toBeLessThan(VST_THEME_QUESTIONS * VST_THEMES.length)
    for (const theme of VST_THEMES) {
      const count = result.themed.filter(q => q.theme === theme.id).length
      expect(count).toBeGreaterThanOrEqual(VST_THEME_MIN_QUESTIONS)
      expect(count).toBeLessThanOrEqual(VST_THEME_QUESTIONS)
    }
    const nearBoundary = result.themed.filter(q => q.position > 1000 && q.position < 9000)
    expect(nearBoundary.length).toBeGreaterThan(result.themed.length * 0.7)
  })

  it('超出水平的层不再出主题题', () => {
    // 学生认识约 4000 词，科普偏强 2000
    expect(result.themed.filter(q => q.position >= 7000)).toHaveLength(0)
  })

  it('认得出科普偏强、情感思维偏弱', () => {
    const trend = Object.fromEntries(result.report.themes.map(t => [t.id, t.trend]))
    expect(trend.science).toBe('strong')
    expect(trend.mind).toBe('weak')
  })

  it('考试词表按难度顺序给出下一步要学的词书', () => {
    const [zhongkao] = result.report.lists
    expect(zhongkao.known).toBeGreaterThan(zhongkao.size * 0.7)
    expect(result.report.nextBook).not.toBeNull()
  })
})
