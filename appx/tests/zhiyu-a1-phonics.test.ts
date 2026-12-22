import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { lesson1Cues, ZHIYU_A1_LESSON_1 } from '@/data/phonics/zhiyu-a1-u1'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const units = JSON.parse(
  readFileSync(path.join(root, 'server/data/runtime/english/books/zhiyu/zhiyu-a1.json'), 'utf8')
) as { units: Array<{ id: string; words: string[] }> }

describe('知语主题词汇 A1 第一课拼读', () => {
  const lessonWords = units.units[0].words

  it('覆盖第一课的每一个词', () => {
    expect(units.units[0].id).toBe('u1')
    expect(Object.keys(ZHIYU_A1_LESSON_1).sort()).toEqual([...lessonWords].sort())
  })

  it('音节和拼读字母块都能拼回原词', () => {
    for (const word of lessonWords) {
      const item = ZHIYU_A1_LESSON_1[word]
      expect(item.syllables.join(''), word).toBe(word)
      expect(item.sounds.length, word).toBe(item.syllables.length)
      expect(item.chunks.join(''), word).toBe(word)
      const marks = lesson1Cues(word)
      expect(marks?.length, word).toBe(item.syllables.length + 1)
    }
  })
})
