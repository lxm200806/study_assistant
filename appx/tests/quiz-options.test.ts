import { describe, expect, it } from 'vitest'
import { buildUniqueMeanings, buildWordOptions } from '@/utils/quiz-options'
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
})
