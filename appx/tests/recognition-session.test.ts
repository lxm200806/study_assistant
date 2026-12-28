import { describe, expect, it } from 'vitest'
import type { Vocabulary } from '@/types/learning'
import {
  averageScore,
  buildRecognitionRoundRows,
  parseRecognitionQuery,
  recognitionChoiceResult,
  recognitionExampleList,
  recognitionNavTitle,
  recognitionStudyWords,
  recognitionOptionClass,
  recognitionProgressPct,
  recognitionReviewMeta,
  recognitionUnitLabel,
  shuffleIndexOrder,
  syllableCueIndex,
  type WordScoreSnapshot
} from '@/utils/recognition-session'

function word(id: string, overrides: Partial<Vocabulary> = {}): Vocabulary {
  return { id, word: id, meaning: `${id} 的释义`, ...overrides }
}

describe('recognition session helpers', () => {
  it('shuffles index order deterministically when random is injected', () => {
    expect(shuffleIndexOrder(0)).toEqual([])
    expect(shuffleIndexOrder(1, () => 0)).toEqual([0])
    expect(shuffleIndexOrder(5, () => 0)).toEqual([1, 2, 3, 4, 0])
    expect([...shuffleIndexOrder(6)].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5])
  })

  it('computes progress across study, quiz, review and done phases', () => {
    expect(recognitionProgressPct('study', 10, 10, 5, 0, false)).toBe(25)
    expect(recognitionProgressPct('quiz', 10, 10, 0, 0, false)).toBe(50)
    expect(recognitionProgressPct('quiz', 10, 10, 0, 0, true)).toBe(55)
    expect(recognitionProgressPct('review', 10, 10, 0, 9, true)).toBe(100)
    expect(recognitionProgressPct('setup', 10, 10, 0, 0, false)).toBe(100)
    expect(recognitionProgressPct('done', 10, 10, 0, 0, false)).toBe(100)
    expect(recognitionProgressPct('study', 0, 0, 0, 0, false)).toBe(0)
  })

  it('counts only the words that are actually studied in the progress bar', () => {
    expect(recognitionProgressPct('study', 10, 4, 2, 0, false)).toBe(14)
    expect(recognitionProgressPct('quiz', 10, 4, 0, 0, false)).toBe(29)
    expect(recognitionProgressPct('quiz', 10, 0, 0, 0, false)).toBe(0)
  })

  it('takes the first choice as final in screening and allows retries in practice', () => {
    expect(recognitionChoiceResult(true, false, false)).toEqual({ firstTryCorrect: false, eventuallyCorrect: false })
    expect(recognitionChoiceResult(true, true, false)).toEqual({ firstTryCorrect: true, eventuallyCorrect: true })
    expect(recognitionChoiceResult(false, false, false)).toBeNull()
    expect(recognitionChoiceResult(false, true, false)).toEqual({ firstTryCorrect: true, eventuallyCorrect: true })
    expect(recognitionChoiceResult(false, true, true)).toEqual({ firstTryCorrect: false, eventuallyCorrect: true })
  })

  it('studies only words that have not been practiced yet', () => {
    const words = [word('old', { practiced: true }), word('new', { practiced: false }), word('unflagged')]
    expect(recognitionStudyWords(words).map(item => item.id)).toEqual(['new', 'unflagged'])
  })

  it('resolves option classes for wrong, unanswered and answered states', () => {
    const options = [
      { id: 'a', label: '甲' },
      { id: 'b', label: '乙' }
    ]
    expect(recognitionOptionClass(0, [0], false, options, 'b')).toBe('wrong')
    expect(recognitionOptionClass(0, [], false, options, 'b')).toBe('')
    expect(recognitionOptionClass(1, [], true, options, 'b')).toBe('correct')
    expect(recognitionOptionClass(0, [], true, options, 'b')).toBe('')
    expect(recognitionOptionClass(9, [], true, options, 'b')).toBe('')
    expect(recognitionOptionClass(1, [], true, options, null)).toBe('')
  })

  it('falls back through exampleItems, examples and example', () => {
    expect(recognitionExampleList(null)).toEqual([])
    expect(
      recognitionExampleList(word('a', { exampleItems: [{ en: ' Hello ', zh: '你好' }, { en: '  ' }] }))
    ).toEqual([{ en: ' Hello ', zh: '你好' }])
    expect(recognitionExampleList(word('a', { examples: ['One.', ' ', 'Two.'] }))).toEqual([
      { en: 'One.' },
      { en: 'Two.' }
    ])
    // 原行为：examples 非空但全是空白时不会继续降级到 example。
    expect(recognitionExampleList(word('a', { examples: ['  '], example: 'Legacy.' }))).toEqual([])
    expect(recognitionExampleList(word('a', { example: ' Legacy. ' }))).toEqual([{ en: ' Legacy. ' }])
    expect(recognitionExampleList(word('a', { example: '  ' }))).toEqual([])
  })

  it('builds review meta chips from present fields only', () => {
    expect(recognitionReviewMeta(null)).toEqual([])
    expect(
      recognitionReviewMeta(
        word('a', {
          senseLabel: 'n. 银行',
          cefr: 'B1',
          topics: ['生活', '旅游'],
          contentType: 'word'
        })
      )
    ).toEqual(['n. 银行', 'CEFR B1', '生活 / 旅游', 'word'])
    expect(recognitionReviewMeta(word('a', { meaning: '只该返回释义外的字段' }))).toEqual([])
  })

  it('averages round scores with rounding', () => {
    const rows = [
      { score: 60, todayScore: 70 },
      { score: 75, todayScore: 80 }
    ]
    expect(averageScore([], 'score')).toBe(0)
    expect(averageScore(rows, 'score')).toBe(68)
    expect(averageScore(rows, 'todayScore')).toBe(75)
  })

  it('assembles round rows from words, scores and correctness', () => {
    const words = [
      word('w1', { word: 'may', display: 'May', meaning: '五月' }),
      word('w2', { word: 'bank', meaning: '银行' })
    ]
    const scores = new Map<string, WordScoreSnapshot>([['w1', { score: 80, todayScore: 90 }]])
    const rows = buildRecognitionRoundRows(words, scores, { w1: true, w2: false }, ['w1'])
    expect(rows).toEqual([
      { id: 'w1', word: 'May', meaning: '五月', correct: true, isNew: true, score: 80, todayScore: 90, gain: 0, dueInDays: null },
      { id: 'w2', word: 'bank', meaning: '银行', correct: false, isNew: false, score: 0, todayScore: 0, gain: 0, dueInDays: null }
    ])
  })

  it('parses page query parameters with defaults and clamping', () => {
    expect(parseRecognitionQuery(null)).toEqual({
      unitCode: '',
      sessionBookCode: '',
      unitNo: 0,
      unitTitle: '',
      autoStart: false,
      unitCount: null
    })
    expect(
      parseRecognitionQuery({
        unit: ' u1 ',
        auto: '1',
        count: '20',
        unitNo: '3.9',
        unitTitle: ' Unit 1 ',
        book: ' pep '
      })
    ).toEqual({
      unitCode: 'u1',
      sessionBookCode: 'pep',
      unitNo: 3,
      unitTitle: 'Unit 1',
      autoStart: true,
      unitCount: 20
    })
    expect(parseRecognitionQuery({ unit: 'u1', auto: 'true', count: '500' })).toMatchObject({
      autoStart: true,
      unitCount: 100
    })
    expect(parseRecognitionQuery({ auto: '1', count: '0', unitNo: 'abc' })).toMatchObject({
      autoStart: false,
      unitCount: null,
      unitNo: 0
    })
  })

  it('builds unit labels and navigation titles', () => {
    expect(recognitionUnitLabel({ unitCode: '', unitNo: 0, unitTitle: '任意' })).toBe('')
    expect(recognitionUnitLabel({ unitCode: 'u1', unitNo: 2, unitTitle: '任意' })).toBe('第2单元')
    expect(recognitionUnitLabel({ unitCode: 'u1', unitNo: 0, unitTitle: '自定义' })).toBe('自定义')
    expect(recognitionUnitLabel({ unitCode: 'u1', unitNo: 0, unitTitle: '' })).toBe('单元学习')
    expect(recognitionNavTitle({ unitCode: '', unitNo: 0, unitTitle: '' })).toBe('认读练习')
    expect(recognitionNavTitle({ unitCode: 'u1', unitNo: 0, unitTitle: '自定义' })).toBe('自定义')
  })

  it('maps slow-audio time to the active syllable cue', () => {
    const cues = [0, 500, 1000]
    expect(syllableCueIndex(0, cues, 1500, 3)).toBe(0)
    expect(syllableCueIndex(480, cues, 1500, 3)).toBe(1)
    expect(syllableCueIndex(1000, cues, 1500, 3)).toBe(2)
    expect(syllableCueIndex(1500, cues, 1500, 3)).toBe(2)
    expect(syllableCueIndex(1501, cues, 1500, 3)).toBe(-1)
    expect(syllableCueIndex(1200, cues, 1500, 2)).toBe(1)
  })
})
