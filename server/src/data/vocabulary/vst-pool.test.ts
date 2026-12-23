import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ENGLISH_RUNTIME } from '../paths'
import {
  VST_BANDS,
  buildVstPool,
  clearVstPoolCache,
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

describe('buildVstPool（真实分片）', () => {
  it('bands 1–5 all populated; band1–4 合计 5,917（方案 §7 口径）', () => {
    const pool = buildVstPool(ENRICHMENT_DIR)
    for (const band of VST_BANDS) {
      expect(pool.words[band].length).toBe(pool.bandSizes[band])
      expect(pool.bandSizes[band]).toBeGreaterThan(500)
    }
    const sum14 = pool.bandSizes[1] + pool.bandSizes[2] + pool.bandSizes[3] + pool.bandSizes[4]
    expect(sum14).toBe(5917)
    // band 5 含 >10,000 与 unranked（§4.2），应明显大于 band 4
    expect(pool.bandSizes[5]).toBeGreaterThan(pool.bandSizes[4])
  })

  it('every entry: lowercase word, non-empty meaningZh, pos classes, audio shape', () => {
    const pool = buildVstPool(ENRICHMENT_DIR)
    for (const band of VST_BANDS) {
      for (const w of pool.words[band]) {
        expect(w.word).toBe(w.word.trim().toLowerCase())
        expect(w.meaningZh.length).toBeGreaterThan(0)
        expect(w.posClasses.length).toBeGreaterThan(0)
        for (const c of w.posClasses) expect(['n', 'v', 'adj', 'adv', 'other']).toContain(c)
        expect(w.audio === null || typeof w.audio === 'string').toBe(true)
      }
    }
  })

  it('words are unique within a band and sorted', () => {
    const pool = buildVstPool(ENRICHMENT_DIR)
    for (const band of VST_BANDS) {
      const seen = new Set<string>()
      let prev = ''
      for (const w of pool.words[band]) {
        expect(seen.has(w.word)).toBe(false)
        seen.add(w.word)
        expect(w.word >= prev).toBe(true)
        prev = w.word
      }
    }
  })

  it('distractor feasibility: every band×posClass has ≥4 words (3 干扰 + 1 正确)', () => {
    const pool = buildVstPool(ENRICHMENT_DIR)
    for (const band of VST_BANDS) {
      const classes = new Map<string, number>()
      for (const w of pool.words[band]) {
        for (const c of w.posClasses) classes.set(c, (classes.get(c) || 0) + 1)
      }
      for (const [c, n] of classes) {
        expect(n, `band${band}.${c}`).toBeGreaterThanOrEqual(4)
      }
    }
  })

  it('listening coverage: audio present for the vast majority', () => {
    const pool = buildVstPool(ENRICHMENT_DIR)
    let withAudio = 0
    let total = 0
    for (const band of VST_BANDS) {
      for (const w of pool.words[band]) {
        total++
        if (w.audio) withAudio++
      }
    }
    expect(withAudio / total).toBeGreaterThan(0.95)
  })

  it('deterministic build; loadVstPool caches and clearVstPoolCache resets', () => {
    const a = buildVstPool(ENRICHMENT_DIR)
    const b = buildVstPool(ENRICHMENT_DIR)
    expect(a).toEqual(b)
    clearVstPoolCache()
    expect(loadVstPool()).toEqual(a)
    clearVstPoolCache()
  })
})