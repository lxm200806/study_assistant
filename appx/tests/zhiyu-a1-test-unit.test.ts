import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function readJson(relative: string) {
  return JSON.parse(readFileSync(path.join(root, relative), 'utf8'))
}

describe('知语 A1 最前面的测试单元', () => {
  const book = readJson('server/data/runtime/english/units/zhiyu-a1.json') as {
    units: Array<{ words: string[] }>
  }
  const test = readJson('server/data/runtime/english/units/zhiyu-a1-test.json') as {
    units: Array<{ id: string; words: string[] }>
  }
  const phonics = readJson('appx/data/phonics/test-unit.json') as {
    ut1: { audio: boolean; words: Record<string, { syllables: string[]; sounds: string[] }> }
    ut2: { audio: boolean; words: Record<string, { syllables: string[] }> }
    ut3: { audio: boolean; words: Record<string, { syllables: string[] }> }
  }
  const report = readJson('appx/data/phonics/test-unit-report.json') as {
    odd: Array<{ word: string; issues: string[] }>
  }
  const bookWords = new Set(book.units.flatMap(unit => unit.words))

  it('三课按 20、50、100 放在课表前面', () => {
    expect(test.units.map(unit => unit.id)).toEqual(['ut1', 'ut2', 'ut3'])
    expect(test.units.map(unit => unit.words.length)).toEqual([20, 50, 100])
    for (const unit of test.units) {
      expect(new Set(unit.words).size).toBe(unit.words.length)
      for (const word of unit.words) expect(bookWords.has(word)).toBe(true)
    }
    const all = test.units.flatMap(unit => unit.words)
    expect(new Set(all).size).toBe(170)
  })

  it('第 1 课合成词的字母能拼回原词，并准备了音节音频', () => {
    expect(phonics.ut1.audio).toBe(true)
    expect(Object.keys(phonics.ut1.words)).toEqual(test.units[0].words)
    for (const [word, item] of Object.entries(phonics.ut1.words)) {
      expect(item.syllables.join(''), word).toBe(word)
      expect(item.sounds.length, word).toBe(item.syllables.length)
    }
  })

  it('第 2 课用来验证，第 3 课把对不上的词留在报告里', () => {
    expect(phonics.ut2.audio).toBe(true)
    expect(Object.keys(phonics.ut2.words)).toEqual(test.units[1].words)
    for (const [word, item] of Object.entries(phonics.ut2.words)) {
      expect(item.syllables.join(''), word).toBe(word)
    }
    const odd = new Set(report.odd.map(item => item.word))
    for (const word of test.units[2].words) {
      if (odd.has(word)) continue
      expect(phonics.ut3.words[word].syllables.join('')).toBe(word)
    }
    expect(report.odd.length).toBeGreaterThan(0)
  })
})
