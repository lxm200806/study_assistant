#!/usr/bin/env ts-node
/**
 * VST 词汇量测试机器人：用两组「学生种子」模拟完整普通测试，比较不同难度排序的估分误差。
 *
 *   K12 路线：小学一年级～高三（12 个年级）× 60/70/80/90/100 分，共 60 个种子；
 *             只掌握国内教材已学到的词，越早学过的词随年级升高遗忘越少。
 *   Cambridge 路线：剑 1/2/3 + KET/PET/FCE 的合格/优秀/卓越，共 12 个种子；
 *             剑少用 Cambridge Power Up 0–4 累计词表代理，KET/PET 用官方词表，
 *             FCE 用 PET + 知语 B2 词表累计代理。
 *
 * 用法（在 server/ 下）：
 *   node ./node_modules/ts-node/dist/bin.js --transpile-only scripts/vst-test-bot.ts
 *   ... --order current|curriculum|textbook|both|all   --runs 1   --route all|k12|cambridge
 *   ... --select coarse|fine|both   （fine：前两层 0–1000 内部再按 100 词细分抽题）
 *   ... --stop current|relative|moderate   --floors current|legacy|adaptive-1500|...
 *   ... --beyond N（覆盖 openLevels 的探测深度上限）  --trace <seedId>（打印单次逐题轨迹）
 *   ... --summary  （只看汇总，不打印每个种子的明细）
 */
import fs from 'node:fs'
import path from 'node:path'
import { ENGLISH_RUNTIME } from '../src/data/paths'
import type { WordEnrichment } from '../src/data/vocabulary/enrichment'
import { loadVstPool, type VstPoolWord } from '../src/data/vocabulary/vst-pool'
import {
  assessVocabulary,
  fitVocabulary,
  isEstimateDone,
  vstLevels,
  type VstAnswerInput,
  type VstLevel,
  type VstModelOptions,
  type VstOutcome
} from '../src/services/vst-logic'

// ── 参数 ─────────────────────────────────────────────────────────────

type OrderId = 'current' | 'curriculum' | 'textbook'
type SelectId = 'coarse' | 'fine'
type StopMode = 'current' | 'relative' | 'moderate'
type FloorPreset = 'current' | 'legacy' | 'mild' | 'weak' | 'low' | 'zero' | 'adaptive' | 'adaptive-low' | 'adaptive-1000' | 'adaptive-1500' | 'adaptive-2000' | 'adaptive-2500' | 'adaptive-extra'

const CURRENT_FLOORS = [
  { floor: 0, prior: 0.7 },
  { floor: 0.04, prior: 0.2 },
  { floor: 0.08, prior: 0.1 }
]

/** floor（额外认识率）选项与先验：调低非零 floor 的先验，减少低词汇量被“额外认识”抬高。 */
const MODEL_PRESETS: Record<FloorPreset, VstModelOptions> = {
  current: {},
  legacy: { floors: CURRENT_FLOORS },
  mild: {
    floors: [
      { floor: 0, prior: 0.8 },
      { floor: 0.03, prior: 0.15 },
      { floor: 0.06, prior: 0.05 }
    ]
  },
  weak: {
    floors: [
      { floor: 0, prior: 0.9 },
      { floor: 0.04, prior: 0.08 },
      { floor: 0.08, prior: 0.02 }
    ]
  },
  low: {
    floors: [
      { floor: 0, prior: 0.95 },
      { floor: 0.02, prior: 0.04 },
      { floor: 0.05, prior: 0.01 }
    ]
  },
  zero: { floors: [{ floor: 0, prior: 1 }] },
  adaptive: {
    floorsByBaseSize: [
      { maxBaseSize: 1200, floors: [{ floor: 0, prior: 0.98 }, { floor: 0.02, prior: 0.015 }, { floor: 0.05, prior: 0.005 }] },
      { maxBaseSize: 3000, floors: [{ floor: 0, prior: 0.9 }, { floor: 0.03, prior: 0.08 }, { floor: 0.06, prior: 0.02 }] },
      { maxBaseSize: Infinity, floors: CURRENT_FLOORS }
    ]
  },
  'adaptive-low': {
    floorsByBaseSize: [
      { maxBaseSize: 1200, floors: [{ floor: 0, prior: 1 }] },
      { maxBaseSize: 3000, floors: [{ floor: 0, prior: 0.9 }, { floor: 0.03, prior: 0.08 }, { floor: 0.06, prior: 0.02 }] },
      { maxBaseSize: Infinity, floors: CURRENT_FLOORS }
    ]
  },
  'adaptive-1000': {
    floorsByBaseSize: [
      { maxBaseSize: 1000, floors: [{ floor: 0, prior: 0.95 }, { floor: 0.02, prior: 0.04 }, { floor: 0.05, prior: 0.01 }] },
      { maxBaseSize: Infinity, floors: CURRENT_FLOORS }
    ]
  },
  'adaptive-1500': {
    floorsByBaseSize: [
      { maxBaseSize: 1000, floors: [{ floor: 0, prior: 0.95 }, { floor: 0.02, prior: 0.04 }, { floor: 0.05, prior: 0.01 }] },
      { maxBaseSize: 1500, floors: [{ floor: 0, prior: 0.85 }, { floor: 0.03, prior: 0.1 }, { floor: 0.06, prior: 0.05 }] },
      { maxBaseSize: Infinity, floors: CURRENT_FLOORS }
    ]
  },
  'adaptive-2000': {
    floorsByBaseSize: [
      { maxBaseSize: 1000, floors: [{ floor: 0, prior: 0.95 }, { floor: 0.02, prior: 0.04 }, { floor: 0.05, prior: 0.01 }] },
      { maxBaseSize: 1500, floors: [{ floor: 0, prior: 0.85 }, { floor: 0.03, prior: 0.1 }, { floor: 0.06, prior: 0.05 }] },
      { maxBaseSize: 2000, floors: [{ floor: 0, prior: 0.9 }, { floor: 0.04, prior: 0.08 }, { floor: 0.08, prior: 0.02 }] },
      { maxBaseSize: Infinity, floors: CURRENT_FLOORS }
    ]
  },
  'adaptive-2500': {
    floorsByBaseSize: [
      { maxBaseSize: 1000, floors: [{ floor: 0, prior: 0.95 }, { floor: 0.02, prior: 0.04 }, { floor: 0.05, prior: 0.01 }] },
      { maxBaseSize: 1500, floors: [{ floor: 0, prior: 0.85 }, { floor: 0.03, prior: 0.1 }, { floor: 0.06, prior: 0.05 }] },
      { maxBaseSize: 2500, floors: [{ floor: 0, prior: 0.9 }, { floor: 0.04, prior: 0.08 }, { floor: 0.08, prior: 0.02 }] },
      { maxBaseSize: Infinity, floors: CURRENT_FLOORS }
    ]
  },
  'adaptive-extra': {
    floorsByBaseSize: [
      { maxBaseSize: 1000, floors: [{ floor: 0, prior: 0.95 }, { floor: 0.02, prior: 0.04 }, { floor: 0.05, prior: 0.01 }] },
      { maxBaseSize: 1500, floors: [{ floor: 0, prior: 0.85 }, { floor: 0.03, prior: 0.1 }, { floor: 0.06, prior: 0.05 }] },
      {
        maxBaseSize: Infinity,
        floors: [
          { floor: 0, prior: 0.65 },
          { floor: 0.04, prior: 0.2 },
          { floor: 0.08, prior: 0.12 },
          { floor: 0.12, prior: 0.03 }
        ]
      }
    ]
  }
}

interface Options {
  orders: OrderId[]
  selections: SelectId[]
  stop: StopMode
  floors: FloorPreset
  runs: number
  route: 'all' | 'k12' | 'cambridge'
  detail: boolean
  trace?: string
  beyondEstimate?: number
}

function parseOptions(): Options {
  const args = process.argv.slice(2)
  const valueOf = (flag: string) => {
    const i = args.indexOf(flag)
    return i >= 0 ? args[i + 1] : undefined
  }
  const orderArg = valueOf('--order') ?? 'all'
  const valid: OrderId[] = ['current', 'curriculum', 'textbook']
  const orders: OrderId[] =
    orderArg === 'all'
      ? valid
      : orderArg === 'both'
        ? ['current', 'curriculum']
        : valid.includes(orderArg as OrderId)
          ? [orderArg as OrderId]
          : (() => {
              throw new Error(`未知排序：${orderArg}（可选 current / curriculum / textbook / both / all）`)
            })()
  const selectArg = valueOf('--select') ?? 'coarse'
  const selections: SelectId[] =
    selectArg === 'both' ? ['coarse', 'fine'] : selectArg === 'fine' ? ['fine'] : ['coarse']
  const runs = Math.max(1, Number(valueOf('--runs') ?? 1) || 1)
  const route = (valueOf('--route') ?? 'all') as Options['route']
  const stopArg = valueOf('--stop') ?? 'current'
  const stop: StopMode = stopArg === 'relative' || stopArg === 'moderate' ? stopArg : 'current'
  const floorsArg = valueOf('--floors') ?? 'current'
  const floors: FloorPreset = (Object.keys(MODEL_PRESETS) as FloorPreset[]).includes(floorsArg as FloorPreset)
    ? (floorsArg as FloorPreset)
    : 'current'
  const beyondRaw = Number(valueOf('--beyond'))
  const beyondEstimate = Number.isFinite(beyondRaw) && beyondRaw > 0 ? beyondRaw : undefined
  return { orders, selections, stop, floors, runs, route, detail: !args.includes('--summary'), trace: valueOf('--trace'), beyondEstimate }
}

// ── 随机数 ────────────────────────────────────────────────────────────

function hashString(value: string): number {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ── 词条元数据 ────────────────────────────────────────────────────────

const CN_DIGIT: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9
}

/** 教材年级学期标签 → 连续序号：小学一上=1 … 小学六下=12，初中七上=13 … 九下=18，高中必修一=19 … 选必四=25。 */
function textbookOrdinalOf(label: string): number | null {
  let m = label.match(/^小学([一二三四五六])([上下])$/)
  if (m) return (CN_DIGIT[m[1]] - 1) * 2 + (m[2] === '上' ? 1 : 2)
  m = label.match(/^初中([七八九])([上下])$/)
  if (m) return 12 + (CN_DIGIT[m[1]] - 7) * 2 + (m[2] === '上' ? 1 : 2)
  m = label.match(/^高中必修([一二三])$/)
  if (m) return 18 + CN_DIGIT[m[1]]
  m = label.match(/^高中选择性必修([一二三四])$/)
  if (m) return 21 + CN_DIGIT[m[1]]
  return null
}

/** 教材序号 → K12 年级（1～12）：小学 1–6、初中 7–9、高中 10–12。 */
function ordinalToGrade(ordinal: number): number {
  if (ordinal <= 12) return Math.ceil(ordinal / 2)
  if (ordinal <= 18) return 6 + Math.ceil((ordinal - 12) / 2)
  if (ordinal <= 20) return 10
  if (ordinal <= 23) return 11
  return 12
}

const CEFR_ORDER = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const
const CEFR_ORDINAL: Record<string, number> = {
  A1: 5, // ≈ 小学三上
  A2: 11, // ≈ 小学六上 / KET
  B1: 18, // ≈ 初中毕业 / PET
  B2: 25, // ≈ 高中毕业 / FCE
  C1: 27,
  C2: 28
}
const CODE_ORDINAL: Record<string, number> = {
  'mse-ket': 11,
  'mse-pet': 18,
  zhongkao: 18,
  gaokao: 25,
  cet4: 26,
  cet6: 27,
  kew1200: 5,
  kew4500: 11,
  kew7200: 18,
  'zhiyu-a1': 5,
  'zhiyu-a2': 11,
  'zhiyu-b1': 18,
  'zhiyu-b2': 25,
  'zhiyu-c1': 27,
  'zhiyu-c2': 28
}

interface WordMeta {
  word: string
  freqRank: number
  textbookOrdinal: number | null
  textbookGrade: number | null
  cefr: string | null
  curriculumKey: number
}

function earliestCefr(entry: WordEnrichment | undefined): string | null {
  if (!entry) return null
  const labels = [...(entry.bookLevels ?? [])]
  if (entry.level) labels.push(entry.level)
  let best: string | null = null
  for (const label of labels) {
    if (!(CEFR_ORDER as readonly string[]).includes(label)) continue
    if (best == null || CEFR_ORDER.indexOf(label as (typeof CEFR_ORDER)[number]) < CEFR_ORDER.indexOf(best as (typeof CEFR_ORDER)[number])) {
      best = label
    }
  }
  return best
}

function loadEnrichment(): Map<string, WordEnrichment> {
  const dir = path.join(ENGLISH_RUNTIME, 'enrichment')
  const map = new Map<string, WordEnrichment>()
  for (const file of fs.readdirSync(dir).filter(f => /^[a-z_]\.json$/.test(f)).sort()) {
    let data: Record<string, WordEnrichment> = {}
    try {
      data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as Record<string, WordEnrichment>
    } catch {
      continue
    }
    for (const [word, entry] of Object.entries(data)) {
      if (entry?.freq) map.set(word, entry)
    }
  }
  return map
}

function buildWordMeta(poolWords: readonly VstPoolWord[], enrichment: Map<string, WordEnrichment>) {
  const map = new Map<string, WordMeta>()
  for (const word of poolWords) {
    const entry = enrichment.get(word.word)
    const levels = entry?.bookLevels ?? []
    let textbookOrdinal: number | null = null
    for (const label of levels) {
      const ordinal = textbookOrdinalOf(label)
      if (ordinal != null && (textbookOrdinal == null || ordinal < textbookOrdinal)) textbookOrdinal = ordinal
    }
    let textbookGrade: number | null = textbookOrdinal != null ? ordinalToGrade(textbookOrdinal) : null
    if (textbookGrade == null) {
      // 只有「小学 / 初中 / 高中」这种不细分年级的标签：按学段起点算
      if (levels.includes('小学')) textbookGrade = 1
      else if (levels.includes('初中')) textbookGrade = 7
      else if (levels.includes('高中')) textbookGrade = 10
    }

    const cefr = earliestCefr(entry)
    const candidates: number[] = []
    if (textbookOrdinal != null) candidates.push(textbookOrdinal)
    else if (textbookGrade != null) candidates.push(textbookGrade <= 6 ? (textbookGrade - 1) * 2 + 1 : textbookGrade <= 9 ? 12 + (textbookGrade - 7) * 2 + 1 : textbookGrade === 10 ? 19 : textbookGrade === 11 ? 21 : 24)
    if (cefr) candidates.push(CEFR_ORDINAL[cefr])
    for (const code of entry?.bookCodes ?? []) {
      const ordinal = CODE_ORDINAL[code]
      if (ordinal != null) candidates.push(ordinal)
    }
    const curriculumKey = candidates.length ? Math.min(...candidates) : 29
    const freqRank = Number(entry?.freq?.rank)
    map.set(word.word, {
      word: word.word,
      freqRank: freqRank > 0 ? freqRank : Number.MAX_SAFE_INTEGER,
      textbookOrdinal,
      textbookGrade,
      cefr,
      curriculumKey
    })
  }
  return map
}

// ── 排序 ──────────────────────────────────────────────────────────────

interface Ordering {
  id: OrderId
  label: string
  words: VstPoolWord[]
  levels: VstLevel[]
  positions: Map<string, number>
}

function makeOrdering(id: Ordering['id'], label: string, words: VstPoolWord[]): Ordering {
  return {
    id,
    label,
    words,
    levels: vstLevels(words.length),
    positions: new Map(words.map((w, i) => [w.word, i]))
  }
}

function buildCurrentOrdering(poolWords: readonly VstPoolWord[]): Ordering {
  return makeOrdering('current', '当前排序（词频名次 + 课内进度名次平均）', [...poolWords])
}

/**
 * 教材序为主：最早年级学期（无教材标签时用 CEFR/考试词表映射）→ 同档内词频兜底。
 * 只用于离线对比，不改动线上 vst-pool。
 */
function buildCurriculumOrdering(poolWords: readonly VstPoolWord[], meta: Map<string, WordMeta>): Ordering {
  const sorted = [...poolWords].sort((a, b) => {
    const ma = meta.get(a.word)!
    const mb = meta.get(b.word)!
    return ma.curriculumKey - mb.curriculumKey || ma.freqRank - mb.freqRank || (a.word < b.word ? -1 : 1)
  })
  return makeOrdering('curriculum', '教材序为主（年级学期/CEFR 为主，词频仅同档兜底）', sorted)
}

/** 教材词（含小学/初中/高中标签）按年级学期严格排前面；非教材词放后面按 CEFR/考试词表 + 词频排。 */
function buildTextbookOrdering(poolWords: readonly VstPoolWord[], meta: Map<string, WordMeta>): Ordering {
  const keyOf = (m: WordMeta): number => {
    if (m.textbookOrdinal != null) return m.textbookOrdinal
    if (m.textbookGrade != null) {
      // 只有「初中 / 高中」等学段标签：按学段起点放到教材词里
      if (m.textbookGrade <= 6) return (m.textbookGrade - 1) * 2 + 1
      if (m.textbookGrade <= 9) return 12 + (m.textbookGrade - 7) * 2 + 1
      if (m.textbookGrade === 10) return 19
      if (m.textbookGrade === 11) return 21
      return 24
    }
    return m.curriculumKey
  }
  const textbook = poolWords.filter(w => meta.get(w.word)!.textbookGrade != null)
  const other = poolWords.filter(w => meta.get(w.word)!.textbookGrade == null)
  textbook.sort((a, b) => {
    const ma = meta.get(a.word)!
    const mb = meta.get(b.word)!
    return keyOf(ma) - keyOf(mb) || ma.freqRank - mb.freqRank || (a.word < b.word ? -1 : 1)
  })
  other.sort((a, b) => {
    const ma = meta.get(a.word)!
    const mb = meta.get(b.word)!
    return keyOf(ma) - keyOf(mb) || ma.freqRank - mb.freqRank || (a.word < b.word ? -1 : 1)
  })
  return makeOrdering('textbook', '教材词按年级学期在前，非教材词按 CEFR/考试词表在后', [...textbook, ...other])
}

// ── 学生种子 ──────────────────────────────────────────────────────────

interface Seed {
  id: string
  route: 'k12' | 'cambridge'
  group: string
  label: string
  prob: (word: string, meta: WordMeta) => number
  /** 知识模型说明（输出报告用） */
  model: string
}

const GRADE_NAMES = ['小学一年级', '小学二年级', '小学三年级', '小学四年级', '小学五年级', '小学六年级', '初一', '初二', '初三', '高一', '高二', '高三']
const K12_SCORES = [60, 70, 80, 90, 100]

/** 同一教材词：当前年级词按得分率掌握，越早学过的词每年多恢复 6 个百分点（封顶 1）。 */
const RECOVERY_PER_YEAR = 0.06

function k12Probability(meta: WordMeta, grade: number, score: number): number {
  if (meta.textbookGrade == null || meta.textbookGrade > grade) return 0
  const base = score / 100
  return Math.min(1, base + RECOVERY_PER_YEAR * (grade - meta.textbookGrade))
}

function k12Seeds(): Seed[] {
  const seeds: Seed[] = []
  for (let grade = 1; grade <= 12; grade++) {
    for (const score of K12_SCORES) {
      seeds.push({
        id: `k12-g${grade}-${score}`,
        route: 'k12',
        group: GRADE_NAMES[grade - 1],
        label: `${GRADE_NAMES[grade - 1]} ${score}分`,
        prob: (_word, meta) => k12Probability(meta, grade, score),
        model: `国内教材年级 ${grade}，得分 ${score}`
      })
    }
  }
  return seeds
}

function bookWordSets(): Map<string, Set<string>> {
  const booksDir = path.join(ENGLISH_RUNTIME, 'books')
  const manifest = JSON.parse(fs.readFileSync(path.join(booksDir, 'manifest.json'), 'utf8')) as {
    books: Array<{ code: string; path: string }>
  }
  const sets = new Map<string, Set<string>>()
  for (const book of manifest.books) {
    let data: { units?: Array<{ words?: string[] }> } = {}
    try {
      data = JSON.parse(fs.readFileSync(path.join(booksDir, book.path), 'utf8'))
    } catch {
      continue
    }
    const set = new Set<string>()
    for (const unit of data.units ?? []) {
      for (const raw of unit.words ?? []) {
        const word = String(raw).split('#')[0].trim().toLowerCase()
        if (word && !/\s/.test(word)) set.add(word)
      }
    }
    sets.set(book.code, set)
  }
  return sets
}

function unionSets(...sets: Set<string>[]): Set<string> {
  const out = new Set<string>()
  for (const set of sets) for (const word of set) out.add(word)
  return out
}

const CW_MASTERY: Record<string, { own: number; lower: number }> = {
  合格: { own: 0.7, lower: 0.92 },
  优秀: { own: 0.85, lower: 0.96 },
  卓越: { own: 0.96, lower: 0.99 }
}

function cambridgeSeeds(poolWords: readonly VstPoolWord[]): Seed[] {
  const books = bookWordSets()
  // 只保留在 VST 题库里的词，避免词表之间口径不一致
  const keep = (set: Set<string>) => {
    const out = new Set<string>()
    for (const w of poolWords) if (set.has(w.word)) out.add(w.word)
    return out
  }
  const b = (code: string) => keep(books.get(code) ?? new Set())
  const j1 = unionSets(b('pu-0'), b('pu-1'))
  const j2 = unionSets(j1, b('pu-2'))
  const j3 = unionSets(j2, b('pu-3'), b('pu-4'))
  const ket = unionSets(j3, b('mse-ket'))
  const pet = unionSets(ket, b('mse-pet'))
  const fce = unionSets(pet, b('zhiyu-b2'))

  const seeds: Seed[] = []
  const addLevel = (levelId: string, levelLabel: string, lower: Set<string>, all: Set<string>, own: number, lowerP: number) => {
    const ownSet = new Set<string>()
    for (const w of all) if (!lower.has(w)) ownSet.add(w)
    seeds.push({
      id: `cam-${levelId}`,
      route: 'cambridge',
      group: levelLabel,
      label: levelLabel,
      prob: (word: string) => (lower.has(word) ? lowerP : ownSet.has(word) ? own : 0),
      model: `${levelLabel}（当前级 ${Math.round(own * 100)}%，低级别 ${Math.round(lowerP * 100)}%）`
    })
  }

  // 剑少：完成该级，当前级 90%，之前级别 97%
  addLevel('j1', '剑1', new Set(), j1, 0.9, 0)
  addLevel('j2', '剑2', j1, j2, 0.9, 0.97)
  addLevel('j3', '剑3', j2, j3, 0.9, 0.97)

  const examLevels: Array<[string, string, Set<string>, Set<string>]> = [
    ['ket', 'KET', j3, ket],
    ['pet', 'PET', ket, pet],
    ['fce', 'FCE', pet, fce]
  ]
  const grades: Array<['pass' | 'merit' | 'distinction', string]> = [
    ['pass', '合格'],
    ['merit', '优秀'],
    ['distinction', '卓越']
  ]
  for (const [levelId, levelLabel, lower, all] of examLevels) {
    for (const [gradeId, gradeLabel] of grades) {
      const mastery = CW_MASTERY[gradeLabel]
      seeds.push({
        id: `cam-${levelId}-${gradeId}`,
        route: 'cambridge',
        group: levelLabel,
        label: `${levelLabel} ${gradeLabel}`,
        prob: (word: string) => {
          if (lower.has(word)) return mastery.lower
          if (all.has(word) && !lower.has(word)) return mastery.own
          return 0
        },
        model: `${levelLabel} ${gradeLabel}（当前级 ${Math.round(mastery.own * 100)}%，低级别 ${Math.round(mastery.lower * 100)}%）`
      })
    }
  }
  return seeds
}

// ── 模拟测试 ──────────────────────────────────────────────────────────

interface SimResult {
  score: number
  low: number
  high: number
  sd: number
  questions: number
}

/** 低分段二级分层的范围与粒度：0–1000 词以内，每 100 词一个细分子层。 */
const FINE_LIMIT = 1000
const FINE_SIZE = 100

function pickUnusedInRange(start: number, end: number, used: Set<number>, rnd: () => number): number | null {
  for (let attempt = 0; attempt < 30; attempt++) {
    const pos = start + Math.floor(rnd() * (end - start))
    if (!used.has(pos)) return pos
  }
  for (let pos = start; pos < end; pos++) if (!used.has(pos)) return pos
  return null
}

/** 停止条件：current＝现有规则；relative＝低分段收紧到 150 词最多 100 题；moderate＝低分段 250 词、仍最多 80 题。 */
function estimateDone(asked: number, state: ReturnType<typeof assessVocabulary>, stop: StopMode): boolean {
  if (stop === 'current') return isEstimateDone(asked, state.sd)
  if (stop === 'moderate') {
    const target = Math.min(400, Math.max(250, 0.15 * state.radar.score))
    return asked >= 80 || (asked >= 30 && state.sd <= target)
  }
  const target = Math.min(400, Math.max(150, 0.12 * state.radar.score))
  return asked >= 100 || (asked >= 30 && state.sd <= target)
}

function simulateOneTest(
  ordering: Ordering,
  probs: Float64Array,
  rnd: () => number,
  selection: SelectId,
  stop: StopMode,
  model: VstModelOptions,
  trace?: (line: string) => void
): SimResult {
  const total = ordering.words.length
  const used = new Set<number>()
  const answers: VstAnswerInput[] = []
  /** 每个 100 词细分子层已答题数（仅前 FINE_LIMIT 词使用）。 */
  const fineAsked = new Map<number, number>()
  let state = assessVocabulary(total, answers, model)
  while (!estimateDone(answers.length, state, stop)) {
    const level = state.nextLevel
    let pos: number | null = null
    if (selection === 'fine' && level.to <= FINE_LIMIT && level.size >= FINE_SIZE) {
      // 粗层不变（探测/停止/openLevels 都按原逻辑），只在粗层内部按 100 词细分挑最接近边界的子层
      const fit = fitVocabulary(total, answers, model)
      const chunks = Math.floor(level.size / FINE_SIZE)
      let bestStart = level.from - 1
      let bestGain = -1
      for (let i = 0; i < chunks; i++) {
        const start = level.from - 1 + i * FINE_SIZE
        const asked = fineAsked.get(start / FINE_SIZE) ?? 0
        const p = Math.min(0.98, Math.max(0.02, fit.known(start + FINE_SIZE / 2 - 0.5)))
        const gain = (FINE_SIZE ** 2 * p * (1 - p)) / (asked * (asked + 1))
        if (gain > bestGain) {
          bestGain = gain
          bestStart = start
        }
      }
      pos = pickUnusedInRange(bestStart, bestStart + FINE_SIZE, used, rnd)
    }
    if (pos == null) {
      do {
        pos = level.from - 1 + Math.floor(rnd() * level.size)
      } while (used.has(pos))
    }
    const chosen: number = pos
    used.add(chosen)
    if (chosen < FINE_LIMIT) {
      const bucket = Math.floor(chosen / FINE_SIZE)
      fineAsked.set(bucket, (fineAsked.get(bucket) ?? 0) + 1)
    }
    let outcome: VstOutcome
    if (rnd() < probs[chosen]) {
      outcome = rnd() < 0.95 ? 'correct' : 'wrong'
    } else {
      outcome = 'unknown'
    }
    answers.push({ position: chosen, outcome })
    state = assessVocabulary(total, answers, model)
    trace?.(
      `#${String(answers.length).padStart(2)} band=${String(level.band).padStart(2)} pos=${String(chosen).padStart(5)} true=${probs[chosen].toFixed(2)} ${outcome.padEnd(7)} score=${String(Math.round(state.radar.score)).padStart(5)} sd=${String(Math.round(state.sd)).padStart(4)}`
    )
  }
  return { score: state.radar.score, low: state.radar.low, high: state.radar.high, sd: state.sd, questions: answers.length }
}

function probsForOrdering(ordering: Ordering, seed: Seed, meta: Map<string, WordMeta>): Float64Array {
  const probs = new Float64Array(ordering.words.length)
  for (let i = 0; i < ordering.words.length; i++) {
    const word = ordering.words[i].word
    probs[i] = seed.prob(word, meta.get(word)!)
  }
  return probs
}

interface SeedReport {
  seed: Seed
  trueVocab: number
  runs: SimResult[]
}

function median(values: number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function fmt(n: number, digits = 0): string {
  return n.toFixed(digits)
}

function main() {
  const options = parseOptions()
  const pool = loadVstPool()
  const enrichment = loadEnrichment()
  const meta = buildWordMeta(pool.words, enrichment)
  const allSeeds = [...k12Seeds(), ...cambridgeSeeds(pool.words)]
  const seeds = allSeeds.filter(seed => options.route === 'all' || seed.route === options.route)

  const orderings: Ordering[] = []
  if (options.orders.includes('current')) orderings.push(buildCurrentOrdering(pool.words))
  if (options.orders.includes('curriculum')) orderings.push(buildCurriculumOrdering(pool.words, meta))
  if (options.orders.includes('textbook')) orderings.push(buildTextbookOrdering(pool.words, meta))

  console.log(`VST 测试机器人：题库 ${pool.words.length} 词，学生种子 ${seeds.length} 个，每个种子测 ${options.runs} 次\n`)

  const watchWords = ['apple', 'banana', 'pencil', 'kite', 'scooter', 'burger', 'backpack', 'teacher', 'sustainable', 'abandon', 'eradicate']
  for (const ordering of orderings) {
    const positions = watchWords.map(w => `${w}:${ordering.positions.has(w) ? ordering.positions.get(w)! + 1 : '-'}`).join('  ')
    console.log(`[${ordering.id}] ${ordering.label}`)
    console.log(`  ${positions}`)
  }
  console.log('')

  // 种子真实词汇量（期望值）
  const trueVocab = new Map<Seed, number>()
  for (const seed of seeds) {
    let sum = 0
    for (const word of pool.words) sum += seed.prob(word.word, meta.get(word.word)!)
    trueVocab.set(seed, sum)
  }

  const summaries: Record<string, { bias: number; mae: number; medianAbs: number; questions: number }> = {}
  const model: VstModelOptions = {
    ...(MODEL_PRESETS[options.floors] ?? {}),
    ...(options.beyondEstimate != null ? { beyondEstimate: options.beyondEstimate } : {})
  }

  for (const ordering of orderings) {
    for (const selection of options.selections) {
      const selectLabel = selection === 'fine' ? '细层抽题（0–1000 每 100 词）' : '粗层抽题（现行）'
      const stopLabel =
        options.stop === 'relative'
          ? '相对停止（低分 sd≤150～400，最多 100 题）'
          : options.stop === 'moderate'
            ? '适度停止（低分 sd≤250～400，最多 80 题）'
            : '现行停止（sd≤400，最多 80 题）'
      console.log(`\n════════ 排序：${ordering.id} · ${selectLabel} · ${stopLabel} · floor=${options.floors} ════════`)
      const reports: SeedReport[] = []
      for (const seed of seeds) {
        const probs = probsForOrdering(ordering, seed, meta)
        const runs: SimResult[] = []
        for (let run = 0; run < options.runs; run++) {
          const rnd = mulberry32(hashString(`${ordering.id}:${seed.id}:${run}`))
          const trace =
            options.trace === seed.id && run === 0
              ? (line: string) => console.log(`  [trace ${seed.id}] ${line}`)
              : undefined
          runs.push(simulateOneTest(ordering, probs, rnd, selection, options.stop, model, trace))
        }
        reports.push({ seed, trueVocab: trueVocab.get(seed)!, runs })
      }

      for (const route of ['k12', 'cambridge'] as const) {
        const subset = reports.filter(r => r.seed.route === route)
        if (!subset.length) continue
        const errors = subset.flatMap(r => r.runs.map(x => x.score - r.trueVocab))
        const absErrors = errors.map(Math.abs)
        const questions = subset.flatMap(r => r.runs.map(x => x.questions))
        const bias = errors.reduce((a, b) => a + b, 0) / errors.length
        const mae = absErrors.reduce((a, b) => a + b, 0) / absErrors.length
        const med = median(absErrors)
        const avgQ = questions.reduce((a, b) => a + b, 0) / questions.length
        summaries[`${ordering.id}:${selection}:${route}`] = { bias, mae, medianAbs: med, questions: avgQ }
        console.log(
          `  ${route === 'k12' ? 'K12' : 'Cambridge'}：偏置 ${fmt(bias, 0)}，MAE ${fmt(mae, 0)}，中位绝对误差 ${fmt(med, 0)}，平均题数 ${fmt(avgQ, 1)}（${subset.length} 个种子 × ${options.runs} 次）`
        )
      }

      if (options.detail) {
        for (const route of ['k12', 'cambridge'] as const) {
          const subset = reports.filter(r => r.seed.route === route)
          if (!subset.length) continue
          console.log(`\n  ── ${route === 'k12' ? 'K12' : 'Cambridge'} 明细 ──`)
          for (const r of subset) {
            const scores = r.runs.map(x => x.score)
            const meanScore = scores.reduce((a, b) => a + b, 0) / scores.length
            const err = meanScore - r.trueVocab
            const avgQ = r.runs.reduce((a, b) => a + b.questions, 0) / r.runs.length
            console.log(
              `    ${r.seed.label.padEnd(14)} 真实 ${String(Math.round(r.trueVocab)).padStart(5)}  估计 ${String(Math.round(meanScore)).padStart(5)}  误差 ${String(Math.round(err)).padStart(6)}  题数 ${avgQ.toFixed(1)}`
            )
          }
        }
      }
      console.log('')
    }
  }

  if (orderings.length * options.selections.length > 1) {
    console.log('════════ 汇总对比 ════════')
    for (const route of ['k12', 'cambridge'] as const) {
      console.log(route === 'k12' ? 'K12：' : 'Cambridge：')
      for (const ordering of orderings) {
        for (const selection of options.selections) {
          const s = summaries[`${ordering.id}:${selection}:${route}`]
          if (!s) continue
          console.log(
            `  ${ordering.id.padEnd(10)} ${selection.padEnd(6)} 偏置 ${fmt(s.bias, 0).padStart(6)}  MAE ${fmt(s.mae, 0).padStart(4)}  中位绝对误差 ${fmt(s.medianAbs, 0).padStart(4)}  题数 ${fmt(s.questions, 1)}`
          )
        }
      }
    }
  }
}

main()
