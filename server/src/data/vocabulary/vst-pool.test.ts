import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ENGLISH_RUNTIME } from '../paths'
import {
  buildVstPool,
  clearVstPoolCache,
  curriculumStage,
  textbookOf,
  loadVstPool,
  posClassOf,
  posClassesOf
} from './vst-pool'

const ENRICHMENT_DIR = path.join(ENGLISH_RUNTIME, 'enrichment')

describe('posClassOf / posClassesOf', () => {
  it('maps pos labels to coarse classes', () => {
    expect(posClassOf('n.')).toBe('n')
    expect(posClassOf('v.')).toBe('v')
    expect(posClassOf('vt.')).toBe('v')
    expect(posClassOf('vi.')).toBe('v')
    expect(posClassOf('aux.')).toBe('v')
    expect(posClassOf('adj.')).toBe('adj')
    expect(posClassOf('adv.')).toBe('adv')
    // 非 n/v/adj/adv 一律 other（num. 不能被前缀误判成 n）
    expect(posClassOf('num.')).toBe('other')
    expect(posClassOf('prep.')).toBe('other')
    expect(posClassOf('pron.')).toBe('other')
    expect(posClassOf('other')).toBe('other')
    expect(posClassOf('')).toBe('other')
  })

  it('dedupes classes and falls back to other', () => {
    expect(posClassesOf(['v.', 'vt.', 'n.'])).toEqual(['v', 'n'])
    expect(posClassesOf(['n.', 'n.'])).toEqual(['n'])
    expect(posClassesOf([])).toEqual(['other'])
    expect(posClassesOf(undefined)).toEqual(['other'])
  })
})

describe('课本阶段', () => {
  it('只认课本和中高考、四六级词表，不认国际分级标签', () => {
    expect(curriculumStage(['CET-4', '小学三上'], [])).toBe(1)
    expect(curriculumStage(['高中必修一', '初中七上'], [])).toBe(2)
    expect(curriculumStage(['A2'], [])).toBe(6)
    expect(curriculumStage(['B1'], ['gaokao'])).toBe(3)
    expect(curriculumStage(undefined, ['cet6'])).toBe(5)
    expect(textbookOf(['A2', 'B1'])).toBeNull()
    expect(textbookOf(['高中必修二'])).toBe(3)
  })
})
describe('buildVstPool（真实分片）', () => {
  const pool = buildVstPool(ENRICHMENT_DIR)

  it('has over ten thousand words with unique spelling and matching positions', () => {
    expect(pool.words.length).toBeGreaterThan(10_000)
    expect(pool.positions.size).toBe(pool.words.length)
    pool.words.forEach((w, i) => expect(pool.positions.get(w.word)).toBe(i))
  })

  it('every entry: lowercase word, non-empty meaningZh, pos classes, audio shape', () => {
    for (const w of pool.words) {
      expect(w.word).toBe(w.word.trim().toLowerCase())
      expect(w.meaningZh.length).toBeGreaterThan(0)
      expect(w.posClasses.length).toBeGreaterThan(0)
      for (const c of w.posClasses) expect(['n', 'v', 'adj', 'adv', 'other']).toContain(c)
      expect(w.audio === null || typeof w.audio === 'string').toBe(true)
    }
  })

  it('drops person names and meanings that give the word away', () => {
    for (const w of pool.words) {
      expect(w.meaningZh).not.toMatch(/人名|男子名|女子名|姓氏/)
      if (w.word.length > 2) expect(w.meaningZh.toLowerCase()).not.toContain(w.word)
    }
  })

  it('drops plain inflections but keeps forms with their own meaning', () => {
    for (const word of ['was', 'took', 'cars']) expect(pool.positions.has(word), word).toBe(false)
    for (const word of ['interesting', 'savings', 'car', 'be']) expect(pool.positions.has(word), word).toBe(true)
  })

  it('orders textbook basics early even when corpus frequency ranks them low', () => {
    const at = (word: string) => pool.positions.get(word) as number
    // 教材词按年级学期严格在前：apple 小学、pencil 小学、banana 小学
    for (const word of ['the', 'teacher', 'apple', 'pencil', 'banana']) expect(at(word), word).toBeLessThan(3000)
    // 非教材词在后面按阶段+词频：sustainable / eradicate 都在非教材尾巴里
    expect(at('sustainable')).toBeGreaterThan(at('apple'))
    expect(at('eradicate')).toBeGreaterThan(at('sustainable'))
  })

  it('tags each word with textbook stage, theme and exam lists', () => {
    const word = (w: string) => pool.words[pool.positions.get(w) as number]
    expect(word('apple')).toMatchObject({ textbook: 1 })
    // 动物、天文都归「科普」；只有一部分词带主题标签
    expect(word('tiger').theme).toBe('science')
    expect(word('planet').theme).toBe('science')
    expect(word('abandon').lists).toContain('gaokao')
    expect(pool.words.filter(w => w.theme === 'science').length).toBeGreaterThan(500)
  })

  it('listening coverage: audio present for the vast majority', () => {
    expect(pool.words.filter(w => w.audio).length / pool.words.length).toBeGreaterThan(0.95)
  })

  it('deterministic build; loadVstPool caches and clearVstPoolCache resets', () => {
    expect(buildVstPool(ENRICHMENT_DIR).words).toEqual(pool.words)
    clearVstPoolCache()
    expect(loadVstPool().words).toEqual(pool.words)
    clearVstPoolCache()
  })
})
