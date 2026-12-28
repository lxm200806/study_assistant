import { describe, expect, it } from 'vitest'
import { getContentTypeLabel } from '../data/taxonomy'
import type { AggregatedWordMastery } from './mastery-aggregate.service'
import {
  buildContentTypeStats,
  buildScoreSummary,
  buildSummary,
  buildTopicStats,
  combinedStatus,
  emptyAggregated,
  pickWeakestTopics,
  toMapWord,
  toWordRow
} from './graph-logic'

function agg(overrides: Partial<AggregatedWordMastery> = {}): AggregatedWordMastery {
  return { ...emptyAggregated('w'), ...overrides }
}

describe('graph logic', () => {
  it('maps aggregated skills to combined status', () => {
    expect(combinedStatus(agg())).toBe('unpracticed')
    expect(combinedStatus(agg({ practiced: false, skill: 'mastered' }))).toBe('unpracticed')
    expect(combinedStatus(agg({ practiced: true, skill: 'mastered' }))).toBe('mastered')
    expect(combinedStatus(agg({ practiced: true, skill: 'partial', mastery: 1 }))).toBe('unfamiliar')
    expect(combinedStatus(agg({ practiced: true, skill: 'partial', mastery: 2 }))).toBe('learning')
    expect(combinedStatus(agg({ practiced: true, skill: 'recognize', mastery: 1 }))).toBe('learning')
    expect(combinedStatus(agg({ practiced: true, skill: 'write', mastery: 1 }))).toBe('learning')
  })

  it('normalizes word rows with defaults', () => {
    expect(toWordRow({ id: 'w1', word: 'bank', meaning: '银行' })).toEqual({
      id: 'w1',
      word: 'bank',
      displayWord: '',
      wordClass: '',
      meaning: '银行',
      phonetic: null,
      phoneticUk: null,
      phoneticUs: null,
      contentType: null,
      topic: null,
      tags: []
    })
    expect(
      toWordRow({
        id: 'w2',
        word: 'may',
        displayWord: 'May',
        wordClass: 'month',
        meaning: '五月',
        phonetic: '/meɪ/',
        contentType: 'fiction',
        topic: 'daily',
        tags: null
      })
    ).toMatchObject({ displayWord: 'May', wordClass: 'month', phonetic: '/meɪ/', tags: [] })
  })

  it('builds map words with score snapshot and today gating', () => {
    const row = toWordRow({
      id: 'w1',
      word: 'may',
      displayWord: 'May',
      wordClass: 'month',
      meaning: '五月',
      contentType: 'fiction',
      topic: 'daily',
      tags: ['a']
    })
    const aggregated = agg({
      practiced: true,
      skill: 'mastered',
      mastery: 5,
      skillLabel: '认识且会写',
      recognize: 5,
      write: 5,
      byType: { reading: 5 },
      lastPractice: new Date('2026-12-20T00:00:00Z')
    })
    const score = {
      wordId: 'w1',
      score: 95,
      recognizeScore: 90,
      writeScore: 80,
      typingScore: 70,
      todayScore: 88,
      todayDate: '2026-12-24',
      practiced: true
    }
    expect(toMapWord(row, aggregated, score, '2026-12-24')).toMatchObject({
      wordId: 'w1',
      word: 'may',
      display: 'May',
      wordClass: 'month',
      contentType: 'fiction',
      topic: 'daily',
      status: 'mastered',
      mastery: 5,
      skillLabel: '认识且会写',
      lastPractice: '2026-12-20T00:00:00.000Z',
      score: 95,
      scoreLabel: '掌握',
      todayScore: 88,
      recognizeScore: 90,
      writeScore: 80,
      typingScore: 70,
      scorePracticed: true
    })
    expect(toMapWord(row, aggregated, score, '2026-12-25').todayScore).toBeNull()

    const bare = toMapWord(toWordRow({ id: 'w2', word: 'bank', meaning: '银行' }), agg(), undefined, '2026-12-24')
    expect(bare).toMatchObject({
      display: undefined,
      wordClass: undefined,
      status: 'unpracticed',
      score: 0,
      scoreLabel: '未练习',
      todayScore: null,
      scorePracticed: false,
      recognizeScore: 0,
      writeScore: 0,
      typingScore: 0
    })
  })

  it('summarizes status counts and coverage', () => {
    expect(buildSummary([])).toEqual({
      mastered: 0,
      learning: 0,
      unfamiliar: 0,
      unpracticed: 0,
      practiced: 0,
      coverageRate: 0
    })
    expect(
      buildSummary([
        { status: 'mastered' },
        { status: 'learning' },
        { status: 'unpracticed' }
      ])
    ).toEqual({
      mastered: 1,
      learning: 1,
      unfamiliar: 0,
      unpracticed: 1,
      practiced: 2,
      coverageRate: 67
    })
  })

  it('summarizes average total and today scores', () => {
    expect(buildScoreSummary([])).toEqual({
      totalScore: 0,
      todayScore: 0,
      practicedWords: 0,
      todayWords: 0,
      masteredWords: 0
    })
    expect(
      buildScoreSummary([
        { scorePracticed: true, score: 80, todayScore: 60 },
        { scorePracticed: true, score: 95, todayScore: 80 },
        { scorePracticed: true, score: 70, todayScore: null },
        { scorePracticed: false, score: 0, todayScore: null }
      ])
    ).toEqual({
      totalScore: 82,
      todayScore: 70,
      practicedWords: 3,
      todayWords: 2,
      // 掌握口径：峰值 ≥ 80（熟练及以上）
      masteredWords: 2
    })
  })

  it('groups content type stats in fixed order and drops empty types', () => {
    const stats = buildContentTypeStats([
      { contentType: 'fiction', status: 'mastered', mastery: 5 },
      { contentType: 'fiction', status: 'learning', mastery: 3 },
      { contentType: 'function', status: 'unfamiliar', mastery: 1 },
      { contentType: 'function', status: 'unpracticed', mastery: 1 }
    ])
    expect(stats).toEqual([
      {
        type: 'fiction',
        label: getContentTypeLabel('fiction'),
        mastered: 1,
        learning: 1,
        weak: 0,
        unpracticed: 0,
        avgMastery: 4,
        wordCount: 2
      },
      {
        type: 'function',
        label: getContentTypeLabel('function'),
        mastered: 0,
        learning: 0,
        weak: 1,
        unpracticed: 1,
        avgMastery: 1,
        wordCount: 2
      }
    ])
  })

  it('groups topic stats sorted by average mastery and ignores unknown topics', () => {
    const stats = buildTopicStats([
      { topic: 'science', status: 'mastered', mastery: 5 },
      { topic: 'daily', status: 'unfamiliar', mastery: 0 },
      { topic: 'daily', status: 'unpracticed', mastery: 2 },
      { topic: 'education', status: 'learning', mastery: 3 },
      { topic: null, status: 'mastered', mastery: 5 }
    ])
    expect(stats.map(item => item.topic)).toEqual(['daily', 'education', 'science'])
    expect(stats[0]).toEqual({
      topic: 'daily',
      label: '日常生活',
      avgMastery: 1,
      weakCount: 2,
      wordCount: 2,
      mastered: 0
    })
    expect(stats[2]).toEqual({
      topic: 'science',
      label: '科学',
      avgMastery: 5,
      weakCount: 0,
      wordCount: 1,
      mastered: 1
    })
  })

  it('picks weakest topics with at least two words', () => {
    const byTopic = [
      { topic: 'daily', label: '日常生活', avgMastery: 1, weakCount: 1, wordCount: 1, mastered: 0 },
      { topic: 'education', label: '教育学习', avgMastery: 2, weakCount: 1, wordCount: 2, mastered: 0 },
      { topic: 'science', label: '科学', avgMastery: 3, weakCount: 0, wordCount: 3, mastered: 1 },
      { topic: 'work', label: '工作职场', avgMastery: 4, weakCount: 0, wordCount: 2, mastered: 1 }
    ] as const
    expect(pickWeakestTopics([...byTopic])).toEqual(['education', 'science', 'work'])
    expect(pickWeakestTopics([...byTopic], 3, 1)).toEqual(['science'])
  })

  it('sorts weakest topics itself instead of trusting the input order', () => {
    const unsorted = [
      { topic: 'work', label: '工作职场', avgMastery: 4, weakCount: 0, wordCount: 2, mastered: 1 },
      { topic: 'education', label: '教育学习', avgMastery: 2, weakCount: 1, wordCount: 2, mastered: 0 },
      { topic: 'science', label: '科学', avgMastery: 3, weakCount: 0, wordCount: 2, mastered: 1 }
    ] as const
    expect(pickWeakestTopics([...unsorted])).toEqual(['education', 'science', 'work'])
  })
})
