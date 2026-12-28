import { describe, expect, it } from 'vitest'
import {
  buildTypingRoundReportRows,
  findNextCardForWord,
  parseTypingQuery,
  rebuildCardsForExamToggle,
  removeDictationCards,
  typingModeLabel,
  typingNavTitle,
  typingProgressPct,
  typingRailClass,
  typingUnitLabel,
  typingWordMasked
} from '@/utils/typing-flow'
import type { SpellCard, SpellWordResult } from '@/utils/typing-session'

describe('typing flow helpers', () => {
  it('parses article and words query parameters', () => {
    expect(parseTypingQuery({ lane: 'article' })).toMatchObject({
      lane: 'article',
      articleId: 'builtin:pep-g3a-2024-u1'
    })
    expect(parseTypingQuery({ article: 'custom-1' })).toMatchObject({
      lane: 'article',
      articleId: 'custom-1'
    })
    expect(parseTypingQuery(null)).toEqual({
      lane: 'words',
      articleId: '',
      unitCode: '',
      sessionBookCode: '',
      unitCount: 20,
      unitNo: 0,
      unitTitle: '',
      autoStart: false,
      wordIds: []
    })
    expect(parseTypingQuery({ words: 'a%2Cb, ,c' })).toMatchObject({ autoStart: true, wordIds: ['a', 'b', 'c'] })
    expect(
      parseTypingQuery({
        unit: ' u1 ',
        count: '50',
        unitNo: '2.7',
        unitTitle: ' U ',
        book: ' pep ',
        auto: 'true'
      })
    ).toMatchObject({
      lane: 'words',
      unitCode: 'u1',
      unitCount: 50,
      unitNo: 2,
      unitTitle: 'U',
      sessionBookCode: 'pep',
      autoStart: true
    })
    expect(parseTypingQuery({ auto: '1', count: '999' })).toMatchObject({
      autoStart: false,
      unitCount: 100
    })
    expect(parseTypingQuery({ count: '0', unitNo: 'abc' })).toMatchObject({
      unitCount: 20,
      unitNo: 0
    })
  })

  it('builds unit labels and navigation titles', () => {
    expect(typingUnitLabel({ unitCode: '', unitNo: 0, unitTitle: '任意' })).toBe('')
    expect(typingUnitLabel({ unitCode: 'u1', unitNo: 2, unitTitle: '任意' })).toBe('第2单元')
    expect(typingUnitLabel({ unitCode: 'u1', unitNo: 0, unitTitle: '自定义' })).toBe('自定义')
    expect(typingUnitLabel({ unitCode: 'u1', unitNo: 0, unitTitle: '' })).toBe('单元拼写')

    expect(typingNavTitle({ lane: 'article', unitCode: 'u1', unitNo: 2, unitTitle: '自定义' })).toBe(
      '拼写练习'
    )
    expect(typingNavTitle({ lane: 'words', unitCode: '', unitNo: 0, unitTitle: '' })).toBe('拼写练习')
    expect(typingNavTitle({ lane: 'words', unitCode: 'u1', unitNo: 2, unitTitle: '自定义' })).toBe(
      '第2单元 · 拼写'
    )
    expect(typingNavTitle({ lane: 'words', unitCode: 'u1', unitNo: 0, unitTitle: '自定义' })).toBe(
      '自定义'
    )
    expect(typingNavTitle({ lane: 'words', unitCode: 'u1', unitNo: 0, unitTitle: '' })).toBe('单元拼写')
  })

  it('computes typing progress percentages', () => {
    expect(typingProgressPct(0, 10, false)).toBe(0)
    expect(typingProgressPct(0, 10, true)).toBe(10)
    expect(typingProgressPct(9, 10, true)).toBe(100)
    expect(typingProgressPct(4, 4, true)).toBe(100)
    expect(typingProgressPct(0, 0, true)).toBe(100)
  })

  it('maps mode labels and rail classes', () => {
    expect(typingModeLabel('follow')).toBe('跟写')
    expect(typingModeLabel('self')).toBe('闪记')
    expect(typingModeLabel('recall')).toBe('默写')
    expect(typingModeLabel('dictation')).toBe('听写')

    expect(typingRailClass('recall', true, true, true, 'recall')).toBe('rail-tab is-on is-current')
    expect(typingRailClass('recall', true, false, true, 'follow')).toBe('rail-tab is-off ')
    expect(typingRailClass('dictation', false, true, true, 'dictation')).toBe(
      'rail-tab is-disabled is-current'
    )
    expect(typingRailClass('dictation', true, true, true, 'follow')).toBe('rail-tab is-on ')
  })

  it('decides whether the target word is masked', () => {
    expect(typingWordMasked(true, true, 'recall', false)).toBe(false)
    expect(typingWordMasked(false, true, 'follow', false)).toBe(true)
    expect(typingWordMasked(false, false, 'follow', false)).toBe(false)
    expect(typingWordMasked(false, false, 'self', false)).toBe(true)
    expect(typingWordMasked(false, false, 'self', true)).toBe(false)
    expect(typingWordMasked(false, false, 'recall', true)).toBe(true)
    expect(typingWordMasked(false, false, 'dictation', true)).toBe(true)
  })

  it('removes dictation cards when sound is turned off', () => {
    const cards: SpellCard[] = [
      { wordIndex: 0, mode: 'recall' },
      { wordIndex: 0, mode: 'dictation' },
      { wordIndex: 1, mode: 'recall' }
    ]
    const fromRecall = removeDictationCards(cards, 0)
    expect(fromRecall.currentRemoved).toBe(false)
    expect(fromRecall.cards).toEqual([
      { wordIndex: 0, mode: 'recall' },
      { wordIndex: 1, mode: 'recall' }
    ])

    const fromDictation = removeDictationCards(cards, 1)
    expect(fromDictation.currentRemoved).toBe(true)
    expect(fromDictation.cards).toEqual([
      { wordIndex: 0, mode: 'recall' },
      { wordIndex: 1, mode: 'recall' }
    ])
  })

  it('rebuilds cards when toggling exam modes', () => {
    const cards: SpellCard[] = [
      { wordIndex: 0, mode: 'follow' },
      { wordIndex: 0, mode: 'recall' },
      { wordIndex: 0, mode: 'dictation' }
    ]
    const turnedOff = rebuildCardsForExamToggle({
      cards,
      cardIndex: 0,
      mode: 'recall',
      examRecall: false,
      examDictation: true,
      words: [{ writeScore: 95 }],
      activeMode: 'follow'
    })
    expect(turnedOff).toEqual([
      { wordIndex: 0, mode: 'follow' },
      { wordIndex: 0, mode: 'dictation' }
    ])

    const turnedOn = rebuildCardsForExamToggle({
      cards: [
        { wordIndex: 0, mode: 'follow' },
        { wordIndex: 0, mode: 'dictation' }
      ],
      cardIndex: 0,
      mode: 'recall',
      examRecall: true,
      examDictation: true,
      words: [{ writeScore: 85 }, { writeScore: 95 }],
      activeMode: 'follow'
    })
    expect(turnedOn).toEqual([
      { wordIndex: 0, mode: 'follow' },
      { wordIndex: 0, mode: 'dictation' },
      { wordIndex: 0, mode: 'recall' }
    ])

    const activeSameMode = rebuildCardsForExamToggle({
      cards: [
        { wordIndex: 0, mode: 'follow' },
        { wordIndex: 0, mode: 'recall' },
        { wordIndex: 0, mode: 'dictation' }
      ],
      cardIndex: 1,
      mode: 'recall',
      examRecall: true,
      examDictation: true,
      words: [{ writeScore: 85 }],
      activeMode: 'recall'
    })
    expect(activeSameMode).toEqual([
      { wordIndex: 0, mode: 'follow' },
      { wordIndex: 0, mode: 'recall' },
      { wordIndex: 0, mode: 'dictation' }
    ])

    const restoredLater = rebuildCardsForExamToggle({
      cards: [
        { wordIndex: 0, mode: 'follow' },
        { wordIndex: 0, mode: 'recall' },
        { wordIndex: 1, mode: 'follow' }
      ],
      cardIndex: 1,
      mode: 'recall',
      examRecall: true,
      examDictation: true,
      words: [{ writeScore: 85 }, { writeScore: 85 }],
      activeMode: 'recall'
    })
    expect(restoredLater).toEqual([
      { wordIndex: 0, mode: 'follow' },
      { wordIndex: 0, mode: 'recall' },
      { wordIndex: 1, mode: 'follow' },
      { wordIndex: 1, mode: 'recall' }
    ])
  })

  it('finds the next card for the same word', () => {
    const cards: SpellCard[] = [
      { wordIndex: 0, mode: 'follow' },
      { wordIndex: 0, mode: 'recall' },
      { wordIndex: 1, mode: 'follow' }
    ]
    expect(findNextCardForWord(cards, 0, 0)).toBe(1)
    expect(findNextCardForWord(cards, 1, 0)).toBe(-1)
    expect(findNextCardForWord(cards, 0, 1)).toBe(2)
    expect(findNextCardForWord(cards, 0, undefined)).toBe(-1)
  })

  it('builds typing round report rows', () => {
    const words = [
      { id: 'w1', word: 'may', display: 'May', meaning: '五月', writeScore: 0 },
      { id: 'w2', word: 'bank', meaning: '银行', writeScore: 80 }
    ]
    const scores = new Map([['w1', { score: 70, todayScore: 50 }]])
    const results: Record<string, SpellWordResult> = {
      w1: { correct: true, graded: true },
      w2: { correct: false, graded: true }
    }
    expect(buildTypingRoundReportRows(words, scores, results)).toEqual([
      { id: 'w1', word: 'May', meaning: '五月', correct: true, isNew: true, score: 70, todayScore: 50, gain: 0, dueInDays: null },
      { id: 'w2', word: 'bank', meaning: '银行', correct: false, isNew: false, score: 0, todayScore: 0, gain: 0, dueInDays: null }
    ])
  })
})
