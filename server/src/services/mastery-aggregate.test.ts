import { describe, expect, it } from 'vitest'
import {
  aggregateBookWordStats,
  aggregateWordMastery,
  buildTypeStatsFromEntry,
  practicedForType,
  skillSnapshot,
  type WordStatEntry
} from './mastery-aggregate.service'

function stat(
  overrides: Partial<WordStatEntry> & Pick<WordStatEntry, 'type'>
): WordStatEntry {
  return {
    wordId: 'w1',
    practiceCount: 3,
    correctCount: 3,
    mastery: 5,
    lastPractice: new Date('2026-11-01T00:00:00Z'),
    ...overrides
  }
}

describe('practicedForType', () => {
  it('only counts the requested skill', () => {
    const stats = [stat({ type: 'reading' })]

    expect(practicedForType(stats, 'reading')).toBe(true)
    expect(practicedForType(stats, 'writing')).toBe(false)
  })

  it('treats any practiced skill as covered when no type is given', () => {
    expect(practicedForType([stat({ type: 'listening' })])).toBe(true)
  })

  it('ignores stats that were never practiced', () => {
    const unpracticed = stat({ type: 'reading', practiceCount: 0 })

    expect(practicedForType([unpracticed], 'reading')).toBe(false)
    expect(practicedForType([unpracticed])).toBe(false)
  })
})

describe('skillSnapshot / aggregation', () => {
  it('takes the weaker of recognition and writing', () => {
    const snapshot = skillSnapshot([
      stat({ type: 'reading', mastery: 5 }),
      stat({ type: 'writing', mastery: 3 })
    ])

    expect(snapshot.mastery).toBe(3)
    expect(snapshot.skill).toBe('partial')
    expect(snapshot.practiced).toBe(true)
  })

  it('labels recognition-only words', () => {
    const snapshot = skillSnapshot([stat({ type: 'reading', mastery: 4 })])

    expect(snapshot.skill).toBe('recognize')
    expect(snapshot.mastery).toBe(4)
  })

  it('aggregates byType and overall mastery', () => {
    const aggregated = aggregateWordMastery([
      stat({ type: 'reading', mastery: 5 }),
      stat({ type: 'writing', mastery: 2 })
    ])

    expect(aggregated?.mastery).toBe(2)
    expect(aggregated?.byType.reading).toBe(5)
    expect(aggregated?.byType.writing).toBe(2)
  })

  it('returns zero mastery for an unpracticed type breakdown', () => {
    const breakdown = buildTypeStatsFromEntry(
      stat({ type: 'writing', practiceCount: 0 })
    )

    expect(breakdown.mastery).toBe(0)
    expect(breakdown.practiceCount).toBe(0)
  })

  it('returns an unpracticed entry for missing words', () => {
    const aggregated = aggregateBookWordStats(['missing'], new Map())

    expect(aggregated.get('missing')?.practiced).toBe(false)
    expect(aggregated.get('missing')?.skillLabel).toBe('未练习')
  })

  it('keeps a real primary state at retrievability 1 and the earliest due across skills', () => {
    const aggregated = aggregateWordMastery([
      stat({
        type: 'reading',
        mastery: 5,
        retrievability: 1,
        fsrsState: 'Review',
        due: new Date('2027-01-10T00:00:00Z')
      }),
      stat({
        type: 'writing',
        mastery: 2,
        retrievability: 1,
        fsrsState: 'Learning',
        due: new Date('2026-12-30T00:00:00Z')
      })
    ])

    expect(aggregated?.retrievability).toBe(1)
    expect(aggregated?.fsrsState).toBe('Review')
    expect(aggregated?.due).toEqual(new Date('2026-12-30T00:00:00Z'))
  })
})

