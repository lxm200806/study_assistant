import { describe, expect, it } from 'vitest'
import {
  buildCoveredSet,
  buildSmartCoverageCandidates,
  computeCoverageScore,
  computeSmartCoverageScore,
  normalizeUnitId,
  pickCoverageWords,
  pickReviewWords,
  pickWeakWords,
  resolveUnitBookWords,
  summarizeBookProgress
} from './coverage-logic'
import {
  aggregateBookWordStats,
  practicedForType,
  type AggregatedWordMastery,
  type WordStatEntry
} from './mastery-aggregate.service'
import { buildFsrsFieldsFromStat, computeWeakPriorityScore } from './review-engine.service'
import { pickSmartQueue } from './smart-queue'

function agg(practiced: boolean, mastery = practiced ? 5 : 0): AggregatedWordMastery {
  return {
    wordId: 'w',
    mastery,
    practiced,
    practiceCount: practiced ? 1 : 0,
    byType: {},
    recognize: null,
    write: null,
    skill: practiced ? 'mastered' : 'none',
    skillLabel: '',
    lastPractice: null
  }
}

function stat(overrides: Partial<WordStatEntry> = {}): WordStatEntry {
  return {
    wordId: 'w',
    type: 'reading',
    practiceCount: 2,
    correctCount: 1,
    mastery: 2,
    lastPractice: new Date('2026-12-01T00:00:00Z'),
    ...overrides
  }
}

function bv(wordId: string, sortOrder = 0) {
  return { wordId, sortOrder }
}

function bookWord(wordId: string, word: string, tags?: string[]) {
  return { wordId, word: { word, tags } }
}

describe('coverage logic', () => {
  it('normalizes unit ids', () => {
    expect(normalizeUnitId(' 1 ')).toBe('u1')
    expect(normalizeUnitId('u2')).toBe('u2')
    expect(normalizeUnitId('')).toBe('')
  })

  it('resolves unit words by curriculum order with tag fallback', () => {
    const bookWords = [
      bookWord('one-id', 'One'),
      bookWord('two-id', 'two'),
      bookWord('three-id', 'three', ['kew-unit:u2'])
    ]
    const units = [{ id: '1', words: ['two', 'ONE', 'missing', 'two'] }]
    expect(resolveUnitBookWords('demo', bookWords, 'u1', units).map(item => item.wordId)).toEqual([
      'two-id',
      'one-id'
    ])
    expect(resolveUnitBookWords('demo', bookWords, 'u2', units).map(item => item.wordId)).toEqual([
      'three-id'
    ])
    // 单元词表匹配不到任何词时退回标签
    expect(resolveUnitBookWords('demo', bookWords, 'u3', [{ id: 'u3', words: ['nope'] }])).toEqual([])
  })

  it('builds covered set from cycle plus globally practiced words', () => {
    const stats = new Map<string, WordStatEntry[]>([
      ['a', [stat({ wordId: 'a', type: 'reading' })]],
      ['b', [stat({ wordId: 'b', type: 'writing' })]]
    ])
    const aggregated = aggregateBookWordStats(['a', 'b', 'c'], stats)
    const covered = buildCoveredSet(['seed'], aggregated, id =>
      practicedForType(stats.get(id) ?? [], 'reading')
    )
    expect([...covered].sort()).toEqual(['a', 'seed'])
  })

  it('scores coverage vs weak modes with FSRS priority', () => {
    const now = new Date('2026-12-24T00:00:00Z')
    const emptyStats = new Map<string, WordStatEntry[]>()
    expect(computeCoverageScore('w', emptyStats, agg(false), false, 'coverage', undefined, now)).toBe(
      1000
    )
    expect(computeCoverageScore('w', emptyStats, agg(true, 5), true, 'coverage', undefined, now)).toBe(
      50
    )
    expect(computeCoverageScore('w', emptyStats, agg(false), false, 'weak', undefined, now)).toBe(500)

    const dueStat = stat({ wordId: 'w', due: new Date('2026-12-20T00:00:00Z') })
    const statsMap = new Map([['w', [dueStat]]])
    expect(computeCoverageScore('w', statsMap, agg(true, 2), false, 'weak', 'reading', now)).toBe(
      computeWeakPriorityScore(buildFsrsFieldsFromStat(dueStat, now), now)
    )
    expect(
      computeCoverageScore('w', statsMap, agg(true, 2), false, 'coverage', 'reading', now)
    ).toBeGreaterThan(0)

    const reviewStat = stat({
      wordId: 'w',
      due: new Date('2026-12-20T00:00:00Z'),
      stability: 5,
      reps: 2,
      fsrsState: 'Review',
      lastReview: new Date('2026-12-15T00:00:00Z'),
      retrievability: 0.4
    })
    const fixedMap = new Map([['w', [reviewStat]]])
    expect(computeCoverageScore('w', fixedMap, agg(true, 2), false, 'coverage', 'reading', now)).toBe(
      computeWeakPriorityScore(buildFsrsFieldsFromStat(reviewStat, now), now)
    )
  })

  it('adds smart urgency deterministically per day and boosts due/new words', () => {
    const now = new Date('2026-12-24T03:00:00Z')
    const emptyStats = new Map<string, WordStatEntry[]>()
    const newScore = computeSmartCoverageScore(
      'u1',
      'w1',
      emptyStats,
      agg(false),
      false,
      false,
      undefined,
      '2026-12-24',
      now
    )
    expect(
      computeSmartCoverageScore(
        'u1',
        'w1',
        emptyStats,
        agg(false),
        false,
        false,
        undefined,
        '2026-12-24',
        now
      )
    ).toBe(newScore)
    expect(newScore).toBeGreaterThan(
      computeSmartCoverageScore(
        'u1',
        'w2',
        emptyStats,
        agg(true, 5),
        true,
        true,
        undefined,
        '2026-12-24',
        now
      )
    )
    expect(
      computeSmartCoverageScore(
        'u1',
        'w1',
        emptyStats,
        agg(false),
        false,
        false,
        undefined,
        '2026-12-25',
        now
      )
    ).not.toBe(newScore)

    const pastDue = stat({
      wordId: 'due',
      due: new Date('2026-12-20T03:00:00Z'),
      stability: 3,
      reps: 3,
      lapses: 0
    })
    const futureDue = stat({
      wordId: 'later',
      due: new Date('2026-12-30T03:00:00Z'),
      stability: 3,
      reps: 3,
      lapses: 0
    })
    const dueMap = new Map([
      ['due', [pastDue]],
      ['later', [futureDue]]
    ])
    const dueScore = computeSmartCoverageScore(
      'u1',
      'due',
      dueMap,
      agg(true, 3),
      true,
      true,
      'reading',
      '2026-12-24',
      now
    )
    const laterScore = computeSmartCoverageScore(
      'u1',
      'later',
      dueMap,
      agg(true, 3),
      true,
      true,
      'reading',
      '2026-12-24',
      now
    )
    expect(dueScore).toBeGreaterThan(laterScore)
  })

  it('picks review words due-first then fills by score', () => {
    const words = [bv('a'), bv('b'), bv('c'), bv('d')]
    const scores: Record<string, number> = { b: 10, c: 20, d: 5 }
    const selected = pickReviewWords({
      bookWords: words,
      count: 3,
      isDue: item => item.wordId === 'a',
      isPracticed: item => item.wordId === 'b' || item.wordId === 'c',
      scoreOf: (item, mode) => (mode === 'weak' ? scores[item.wordId] ?? 0 : 0)
    })
    expect(selected.map(item => item.wordId)).toEqual(['a', 'c', 'b'])
  })

  it('falls back to new words when a book has no practiced words in review mode', () => {
    const words = [bv('a'), bv('b'), bv('c')]
    const scores: Record<string, number> = { a: 5, b: 9, c: 1 }
    const selected = pickReviewWords({
      bookWords: words,
      count: 2,
      isDue: () => false,
      isPracticed: () => false,
      scoreOf: item => scores[item.wordId]
    })
    expect(selected.map(item => item.wordId)).toEqual(['b', 'a'])
  })

  it('picks weak words from practiced first and discounts covered new words', () => {
    const words = [bv('a'), bv('b'), bv('c'), bv('d')]
    const selected = pickWeakWords({
      bookWords: words,
      count: 3,
      isPracticed: item => item.wordId === 'a' || item.wordId === 'b',
      isCovered: item => item.wordId === 'c',
      scoreOf: (item, mode) => {
        if (mode !== 'weak') return 0
        return { a: 10, b: 5, c: 900, d: 0 }[item.wordId] ?? 0
      }
    })
    expect(selected.map(item => item.wordId)).toEqual(['a', 'b', 'd'])
  })

  it('picks coverage words new first, then due reviews, then fallback', () => {
    const words = [bv('a'), bv('b'), bv('c'), bv('d')]
    const selected = pickCoverageWords({
      bookWords: words,
      count: 3,
      isPracticed: item => item.wordId !== 'a',
      isDue: item => item.wordId === 'c',
      isCovered: () => false,
      scoreOf: (item, mode) => (mode === 'weak' && item.wordId === 'd' ? 10 : 0)
    })
    expect(selected.map(item => item.wordId)).toEqual(['a', 'c', 'd'])

    // 新词够一组时带覆盖降权仍然全取新词（与原逻辑一致）
    const allNew = pickCoverageWords({
      bookWords: [bv('a'), bv('b')],
      count: 3,
      isPracticed: () => false,
      isDue: () => false,
      isCovered: item => item.wordId === 'b',
      scoreOf: () => 0
    })
    expect(allNew.map(item => item.wordId)).toEqual(['a', 'b'])
  })

  it('builds smart candidates with exclusion flags and stat markers', () => {
    const now = new Date('2026-12-24T03:00:00Z')
    const words = [bv('w1', 1), bv('w2', 2), bv('w3', 3), bv('w4', 4)]
    const statsMap = new Map<string, WordStatEntry[]>([
      [
        'w1',
        [
          stat({
            wordId: 'w1',
            type: 'reading',
            due: new Date('2026-12-20T03:00:00Z'),
            recentLapse: true,
            lapses: 2
          })
        ]
      ]
    ])
    const aggregated = new Map<string, AggregatedWordMastery>([
      ['w1', agg(false)],
      ['w2', agg(true)],
      ['w3', agg(true)],
      ['w4', agg(true)]
    ])
    const candidates = buildSmartCoverageCandidates({
      userId: 'u1',
      bookWords: words,
      statsMap,
      aggregated,
      coveredSet: new Set(),
      isPracticed: id => id === 'w4',
      trainingType: 'reading',
      dayKey: '2026-12-24',
      now,
      remedialIds: new Set(['w2']),
      finishedIds: new Set(['w3']),
      eligibleRepeatIds: new Set(['w4'])
    })
    expect(candidates.map(item => item.id)).toEqual(['w1', 'w4'])
    expect(candidates[0]).toMatchObject({
      order: 1,
      isNew: true,
      due: true,
      weak: true,
      recentWrong: true,
      lapses: 2
    })
    expect(candidates[1]).toMatchObject({
      order: 4,
      isNew: false,
      due: false,
      weak: true,
      recentWrong: false,
      lapses: 0
    })
  })

  it('prunes unselectable candidates without changing the picked queue', () => {
    const now = new Date('2026-12-24T04:00:00Z')
    const bookWords = Array.from({ length: 200 }, (_, i) => bv(`w${i}`, i))
    const statsMap = new Map<string, WordStatEntry[]>()
    for (let i = 0; i < 120; i++) {
      statsMap.set(`w${i}`, [stat({
        wordId: `w${i}`, type: i % 7 === 0 ? 'writing' : 'reading', reps: 3, stability: 20, difficulty: 5,
        fsrsState: 'Review', lapses: i % 4, recentLapse: i % 11 === 0,
        lastReview: new Date(+now - 86_400_000), due: new Date(+now + ((i % 5) - 1) * 86_400_000)
      })])
    }
    const base = {
      userId: 'u1', bookWords, statsMap, coveredSet: new Set(['w150']), trainingType: 'reading',
      isPracticed: (id: string) => practicedForType(statsMap.get(id) ?? [], 'reading'),
      dayKey: '2026-12-24', now, remedialIds: new Set(['w0']), finishedIds: new Set(['w5']),
      eligibleRepeatIds: new Set(['w3'])
    }
    const full = buildSmartCoverageCandidates({
      ...base, aggregated: aggregateBookWordStats(bookWords.map(w => w.wordId), statsMap)
    })
    for (const dailyNewRemaining of [0, 4, 10]) {
      const pruned = buildSmartCoverageCandidates({
        ...base, aggregated: aggregateBookWordStats([...statsMap.keys()], statsMap),
        prune: { includeNew: dailyNewRemaining > 0 }
      })
      expect(pruned.length).toBeLessThan(full.length)
      expect(pickSmartQueue(pruned, { count: 10, dailyNewRemaining }))
        .toEqual(pickSmartQueue(full, { count: 10, dailyNewRemaining }))
    }
  })

  it('summarizes book progress for words and phrases', () => {
    const vocabulary = [
      { wordId: 'w1', word: { word: 'apple' } },
      { wordId: 'w2', word: { word: 'ice cream' } },
      { wordId: 'w3', word: { word: 'book' } }
    ]
    const aggregated = new Map<string, AggregatedWordMastery>([
      ['w1', agg(true)],
      ['w2', agg(true)],
      ['w3', agg(false)]
    ])
    expect(summarizeBookProgress(vocabulary, aggregated)).toEqual({
      singleWordCount: 2,
      phraseCount: 1,
      practicedSingleWordCount: 1,
      practicedPhraseCount: 1,
      practicedCount: 2
    })
  })
})
