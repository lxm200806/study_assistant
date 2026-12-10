import { describe, expect, it } from 'vitest'
import { buildMeaningOptions, buildUniqueMeanings, buildWordOptions } from '@/utils/quiz-options'
import type { Vocabulary } from '@/types/learning'

function word(id: string, text: string): Vocabulary {
  return { id, word: text, meaning: `${text} 的意思` }
}

describe('appx quiz options', () => {
  it('builds one correct word and unique distractors', () => {
    const pool = [word('1', 'apple'), word('2', 'banana'), word('3', 'orange'), word('4', 'pear')]
    const options = buildWordOptions(pool[0], pool, 4)
    expect(options).toHaveLength(4)
    expect(options.filter(option => option.id === '1')).toHaveLength(1)
    expect(options.map(option => option.id).sort()).toEqual(['1', '2', '3', '4'])
  })

  it('builds unique meanings and fills missing distractors', () => {
    const options = buildUniqueMeanings('apple', ['苹果', '香蕉', 'APPLE', '橘子'], 4)
    expect(options).toHaveLength(4)
    expect(options).toContain('apple')
    expect(options.filter(option => option.toLowerCase() === 'apple')).toHaveLength(1)
  })

  it('builds English prompt + Chinese options with unique meanings', () => {
    const pool = [
      { id: '1', word: 'apple', meaning: '苹果' },
      { id: '2', word: 'banana', meaning: '香蕉' },
      { id: '3', word: 'orange', meaning: '橘子' },
      { id: '4', word: 'pear', meaning: '苹果' }
    ] as Vocabulary[]
    const options = buildMeaningOptions(pool[0], pool, 4)
    expect(options).toHaveLength(4)
    expect(options.filter(option => option.id === '1')).toHaveLength(1)
    expect(options.map(option => option.label)).toEqual(
      expect.arrayContaining(['苹果', '香蕉', '橘子'])
    )
  })
})
