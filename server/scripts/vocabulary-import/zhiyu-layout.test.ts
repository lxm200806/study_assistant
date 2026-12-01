import { describe, expect, it } from 'vitest'
import {
  buildZhiyuVolumes,
  compareZhiyuWords,
  zhiyuTopicLabel,
  ZHIYU_MAX_UNIT,
  ZHIYU_MIN_POOL_UNIT,
  type ZhiyuLevel,
  type ZhiyuWordInput
} from './zhiyu-layout'

function makeWords(
  count: number,
  level: ZhiyuLevel,
  topic: string,
  frequencyRank = 0,
  bookCount = 1,
  prefix = topic
): ZhiyuWordInput[] {
  return Array.from({ length: count }, (_, index) => ({
    word: `${prefix}-${index}`,
    level,
    topic,
    frequencyRank,
    bookCount
  }))
}

function unitWords(words: ZhiyuWordInput[]): string[] {
  const volumes = buildZhiyuVolumes(words)
  return volumes.flatMap(volume => volume.units.flatMap(unit => unit.words))
}

describe('buildZhiyuVolumes', () => {
  it('按级别分册，且每个词只出现一次', () => {
    const words = [
      ...makeWords(20, 'A1', 'daily'),
      ...makeWords(20, 'A2', 'daily', 0, 1, 'a2'),
      ...makeWords(20, 'B1', 'daily', 0, 1, 'b1')
    ]

    const volumes = buildZhiyuVolumes(words)
    expect(volumes.map(volume => volume.level)).toEqual(['A1', 'A2', 'B1'])

    const flattened = volumes.flatMap(volume => volume.units.flatMap(unit => unit.words))
    expect(flattened).toHaveLength(words.length)
    expect(new Set(flattened).size).toBe(words.length)
    expect(volumes.map(volume => volume.wordCount)).toEqual([20, 20, 20])
  })

  it('主题按平均词频排序，高频主题在前', () => {
    const words = [
      ...makeWords(20, 'A1', 'daily', 5, 1, 'slow'),
      ...makeWords(20, 'A1', 'nature', 1, 1, 'fast')
    ]

    const [volume] = buildZhiyuVolumes(words)
    expect(volume.units[0].title).toBe('自然动物')
    expect(volume.units[1].title).toBe('日常生活')
  })

  it('小主题并入综合单元，大主题拆成两个连续单元', () => {
    const words = [
      ...makeWords(45, 'A1', 'daily', 0, 1, 'daily'),
      ...makeWords(8, 'A1', 'sport', 1, 1, 'sport'),
      ...makeWords(7, 'A1', 'city', 1, 1, 'city')
    ]

    const [volume] = buildZhiyuVolumes(words)
    const dailyUnits = volume.units.filter(unit => unit.title.startsWith('日常生活'))
    const merged = volume.units.find(unit => unit.title.startsWith('综合单元'))

    expect(dailyUnits).toHaveLength(2)
    expect(dailyUnits[0].title).toBe('日常生活（1/2）')
    expect(dailyUnits[1].title).toBe('日常生活（2/2）')
    expect(merged?.words).toHaveLength(15)
    expect(merged?.title).toContain('体育运动')
    expect(merged?.title).toContain('城市生活')
    expect(merged?.words.length).toBeGreaterThanOrEqual(ZHIYU_MIN_POOL_UNIT)
  })

  it('25 词主题独立成单元，26 词主题均分为两个 13 词单元', () => {
    const words = [
      ...makeWords(25, 'A1', 'daily', 0, 1, 'daily'),
      ...makeWords(26, 'A2', 'nature', 0, 1, 'nature')
    ]

    const volumes = buildZhiyuVolumes(words)
    expect(volumes[0].units).toHaveLength(1)
    expect(volumes[0].units[0].words).toHaveLength(25)
    expect(volumes[1].units).toHaveLength(2)
    expect(volumes[1].units.map(unit => unit.words.length)).toEqual([13, 13])
  })

  it('单元词数保持在大致 20 词范围内', () => {
    const words = [
      ...makeWords(57, 'B2', 'daily', 0, 2, 'daily'),
      ...makeWords(13, 'B2', 'sport', 1, 1, 'sport'),
      ...makeWords(11, 'B2', 'city', 2, 1, 'city'),
      ...makeWords(3, 'B2', 'media', 3, 1, 'media')
    ]

    const [volume] = buildZhiyuVolumes(words)
    for (const unit of volume.units) {
      expect(unit.words.length).toBeGreaterThanOrEqual(ZHIYU_MIN_POOL_UNIT)
      expect(unit.words.length).toBeLessThanOrEqual(ZHIYU_MAX_UNIT)
    }
    expect(volume.wordCount).toBe(84)
  })

  it('综合单元标题里的 uncategorized 显示为通用词汇', () => {
    const words = [
      ...makeWords(10, 'A1', 'uncategorized', 0, 1, 'misc'),
      ...makeWords(10, 'A1', 'history', 0, 1, 'history')
    ]

    const [volume] = buildZhiyuVolumes(words)
    expect(volume.units[0].title).toContain('通用词汇')
  })

  it('相同输入产生完全一致的编排', () => {
    const words = [
      ...makeWords(30, 'A1', 'daily', 0, 2, 'daily'),
      ...makeWords(9, 'A1', 'sport', 1, 1, 'sport')
    ]
    expect(buildZhiyuVolumes(words)).toEqual(buildZhiyuVolumes([...words]))
  })

  it('拒绝重复词条与未知级别', () => {
    expect(() =>
      buildZhiyuVolumes([
        ...makeWords(1, 'A1', 'daily'),
        ...makeWords(1, 'A1', 'daily')
      ])
    ).toThrow(/重复词条/)

    expect(() =>
      buildZhiyuVolumes([{ ...makeWords(1, 'A1', 'daily')[0], level: 'D1' as ZhiyuLevel }])
    ).toThrow(/未知级别/)
  })

  it('同频次时被更多词书收录的词排在前面', () => {
    const words: ZhiyuWordInput[] = [
      { word: 'rare', level: 'A1', topic: 'daily', frequencyRank: 2, bookCount: 1 },
      { word: 'common', level: 'A1', topic: 'daily', frequencyRank: 2, bookCount: 9 }
    ]
    expect([...words].sort(compareZhiyuWords).map(word => word.word)).toEqual([
      'common',
      'rare'
    ])
  })
})

describe('zhiyuTopicLabel', () => {
  it('uses taxonomy labels and overrides uncategorized', () => {
    expect(zhiyuTopicLabel('daily')).toBe('日常生活')
    expect(zhiyuTopicLabel('uncategorized')).toBe('通用词汇')
    expect(zhiyuTopicLabel('unknown-topic')).toBe('通用词汇')
  })
})
