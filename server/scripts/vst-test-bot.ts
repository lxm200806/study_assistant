#!/usr/bin/env ts-node
/**
 * VST 词汇量测试机器人：用两组「学生种子」模拟完整普通测试，比较不同难度排序的估分误差。
 *
 *   K12 路线：小学一年级～高三（12 个年级）× 60/70/80/90/100 分，共 60 个种子；
 *             只掌握国内教材已学到的词，越早学过的词随年级升高遗忘越少，
 *             高分学生少量提前学下一年词，非教材词只有高频词底子。
 *   Cambridge 路线：剑 1/2/3 + KET/PET/FCE 的合格/优秀/卓越，共 12 个种子；
 *             剑少用 Cambridge Power Up 0–4 累计词表代理，KET/PET 用官方词表，
 *             FCE 用 PET + 知语 B2 + 高考词表累计代理；词表外的高频词有指数衰减底子。
 *   exam 路线：中考 / 高考 / 四级 / 六级备考画像，共 4 个种子。
 *   guess 路线：1000/3000/6000 词画像的诚实学生与爱猜学生对照，共 6 个种子。
 *
 * 用法（在 server/ 下）：
 *   node ./node_modules/ts-node/dist/bin.js --transpile-only scripts/vst-test-bot.ts
 *   ... --order current|blend|curriculum|textbook|freq50k|both|all   --runs 1   --route all|k12|cambridge|exam|guess
 *   ... --select coarse|fine|both   （fine：前两层 0–1000 内部再按 100 词细分抽题）
 *   ... --stop current|relative|moderate   --floors current|legacy|adaptive-1500|...
 *   ... --beyond N（覆盖 openLevels 的探测深度上限）  --pick gain|variance（层选择策略）
 *   ... --trace <seedId>（打印单次逐题轨迹）
 *   ... --summary  （只看汇总，不打印每个种子的明细）
 */
import fs from 'node:fs'
import path from 'node:path'
import { ENGLISH_RUNTIME } from '../src/data/paths'
import type { WordEnrichment } from '../src/data/vocabulary/enrichment'
import { curriculumStage, earliestTextbookOrdinal, loadVstPool, type VstPoolWord } from '../src/data/vocabulary/vst-pool'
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

type OrderId = 'current' | 'blend' | 'curriculum' | 'textbook' | 'freq50k'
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
  route: 'all' | 'k12' | 'cambridge' | 'exam' | 'guess'
  detail: boolean
  trace?: string
  beyondEstimate?: number
  pick?: 'variance' | 'gain'
}

function parseOptions(): Options {
  const args = process.argv.slice(2)
  const valueOf = (flag: string) => {
    const i = args.indexOf(flag)
    return i >= 0 ? args[i + 1] : undefined
  }
  const orderArg = valueOf('--order') ?? 'all'
  const valid: OrderId[] = ['current', 'blend', 'curriculum', 'textbook', 'freq50k']
  const orders: OrderId[] =
    orderArg === 'all'
      ? valid
      : orderArg === 'both'
        ? ['current', 'blend']
        : valid.includes(orderArg as OrderId)
          ? [orderArg as OrderId]
          : (() => {
              throw new Error(`未知排序：${orderArg}（可选 current / blend / curriculum / textbook / freq50k / both / all）`)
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
  const pickArg = valueOf('--pick')
  const pick: Options['pick'] = pickArg === 'gain' ? 'gain' : pickArg === 'variance' ? 'variance' : undefined
  return { orders, selections, stop, floors, runs, route, detail: !args.includes('--summary'), trace: valueOf('--trace'), beyondEstimate, pick }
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
// 教材学期序号与课内阶段直接复用 vst-pool 的生产实现，保证机器人与生产排序一致。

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
  /** 生产排序用的课内阶段（curriculumStage：小学 1 … 其他 6） */
  stage: number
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

const EXAM_LIST_CODES = ['zhongkao', 'mse-ket', 'gaokao', 'mse-pet', 'cet4', 'cet6']

function buildWordMeta(poolWords: readonly VstPoolWord[], enrichment: Map<string, WordEnrichment>) {
  const map = new Map<string, WordMeta>()
  for (const word of poolWords) {
    const entry = enrichment.get(word.word)
    const levels = entry?.bookLevels ?? []
    const textbookOrdinal = earliestTextbookOrdinal(levels)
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
    const lists = EXAM_LIST_CODES.filter(code => entry?.bookCodes?.includes(code))
    map.set(word.word, {
      word: word.word,
      freqRank: freqRank > 0 ? freqRank : Number.MAX_SAFE_INTEGER,
      textbookOrdinal,
      textbookGrade,
      cefr,
      curriculumKey,
      stage: curriculumStage(entry?.bookLevels, lists)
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

/** 生产排序＝loadVstPool 直接给出的顺序（教材词按年级学期在前，非教材词按阶段+词频）。 */
function buildCurrentOrdering(poolWords: readonly VstPoolWord[]): Ordering {
  return makeOrdering('current', '生产排序（教材词按年级学期在前，非教材词按阶段+词频）', [...poolWords])
}

/** 旧生产排序：词频名次与课内阶段名次平均（对比基线）。 */
function buildBlendOrdering(poolWords: readonly VstPoolWord[], meta: Map<string, WordMeta>): Ordering {
  const byFrequency = [...poolWords].sort(
    (a, b) => meta.get(a.word)!.freqRank - meta.get(b.word)!.freqRank || (a.word < b.word ? -1 : 1)
  )
  const byStage = [...poolWords].sort(
    (a, b) => meta.get(a.word)!.stage - meta.get(b.word)!.stage || meta.get(a.word)!.freqRank - meta.get(b.word)!.freqRank || (a.word < b.word ? -1 : 1)
  )
  const score = new Map<string, number>()
  for (const order of [byFrequency, byStage]) {
    order.forEach((word, index) => score.set(word.word, (score.get(word.word) ?? 0) + index))
  }
  const blended = [...poolWords].sort(
    (a, b) => score.get(a.word)! - score.get(b.word)! || meta.get(a.word)!.freqRank - meta.get(b.word)!.freqRank || (a.word < b.word ? -1 : 1)
  )
  return makeOrdering('blend', '旧生产排序（词频名次 + 课内阶段名次平均）', blended)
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

/**
 * 知语 50k 阅读词频（build/english/freq/zhiyu_freq_read_50k.txt，本地生成文件）：
 * 词 → 名次。文件不存在时返回空表（该排序退化为教材序 + 现有词频）。
 */
function loadFreq50kRanks(): Map<string, number> {
  const ranks = new Map<string, number>()
  const file = path.resolve(ENGLISH_RUNTIME, '../../build/english/freq/zhiyu_freq_read_50k.txt')
  if (!fs.existsSync(file)) return ranks
  const lines = fs.readFileSync(file, 'utf8').split('\n')
  let rank = 0
  for (const line of lines) {
    if (!line || line.startsWith('#')) continue
    const word = line.split('\t')[0].trim().toLowerCase()
    if (word) ranks.set(word, rank++)
  }
  return ranks
}

/**
 * 混合排序：教材词按年级学期严格排前面（同 textbook），
 * 非教材词按知语 50k 阅读词频排（缺失的词按现有词频名次垫后）。
 * 用中国人自己的阅读词频替代通用网络词频，只影响非教材尾巴。
 */
function buildFreq50kOrdering(poolWords: readonly VstPoolWord[], meta: Map<string, WordMeta>, ranks50k: Map<string, number>): Ordering {
  const keyOf = (m: WordMeta): number => {
    if (m.textbookOrdinal != null) return m.textbookOrdinal
    if (m.textbookGrade != null) {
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
  const missing = ranks50k.size
  other.sort((a, b) => {
    const ma = meta.get(a.word)!
    const mb = meta.get(b.word)!
    const ra = ranks50k.get(a.word) ?? missing + ma.freqRank
    const rb = ranks50k.get(b.word) ?? missing + mb.freqRank
    return ra - rb || ma.freqRank - mb.freqRank || (a.word < b.word ? -1 : 1)
  })
  return makeOrdering('freq50k', '教材词在前，非教材词按知语 50k 阅读词频（缺失按现有词频垫后）', [...textbook, ...other])
}

/** 教材词（含小学/初中/高中标签）按年级学期严格排前面；非教材词放后面按课内阶段 + 词频排（与 vst-pool 生产排序一致）。 */
function buildTextbookOrdering(poolWords: readonly VstPoolWord[], meta: Map<string, WordMeta>): Ordering {
  const keyOf = (m: WordMeta): number =>
    m.textbookOrdinal ?? (m.textbookGrade != null ? m.stage : Number.MAX_SAFE_INTEGER)
  const textbook = poolWords.filter(w => meta.get(w.word)!.textbookGrade != null)
  const other = poolWords.filter(w => meta.get(w.word)!.textbookGrade == null)
  const byKey = (a: VstPoolWord, b: VstPoolWord) => {
    const ma = meta.get(a.word)!
    const mb = meta.get(b.word)!
    return keyOf(ma) - keyOf(mb) || ma.stage - mb.stage || ma.freqRank - mb.freqRank || (a.word < b.word ? -1 : 1)
  }
  textbook.sort(byKey)
  other.sort(byKey)
  return makeOrdering('textbook', '教材词按年级学期在前，非教材词按课内阶段+词频在后（生产排序）', [...textbook, ...other])
}

// ── 学生种子 ──────────────────────────────────────────────────────────

interface Seed {
  id: string
  route: 'k12' | 'cambridge' | 'exam' | 'guess'
  group: string
  label: string
  prob: (word: string, meta: WordMeta, pos: number) => number
  /** 不认识时去猜 4 选 1 的概率（诚实学生为 0） */
  guess: number
  /** 知识模型说明（输出报告用） */
  model: string
}

const GRADE_NAMES = ['小学一年级', '小学二年级', '小学三年级', '小学四年级', '小学五年级', '小学六年级', '初一', '初二', '初三', '高一', '高二', '高三']
const K12_SCORES = [60, 70, 80, 90, 100]

/** 同一教材词：当前年级词按得分率掌握，越早学过的词每年多恢复 6 个百分点（封顶 1）。 */
const RECOVERY_PER_YEAR = 0.06
/** 提前学：满分学生每提前一个学期多掌握 12 个百分点，最多提前 6 个学期，随学期数线性衰减。 */
const AHEAD_PER_SEMESTER = 0.12

/** 通用高频词底子：词表外的词仍有一点认识概率（生活/媒体接触），随难度指数衰减。 */
const BASELINE_TAU = 2500
function baselineProb(rank: number, g: number): number {
  return rank > 0 ? g * Math.exp(-rank / BASELINE_TAU) : 0
}

function k12Probability(meta: WordMeta, grade: number, score: number): number {
  const base = score / 100
  // 非教材词只有高频词底子（学生生活里也会碰到一些）
  if (meta.textbookGrade == null) return baselineProb(meta.freqRank, 0.04 * base)
  if (meta.textbookGrade <= grade) return Math.min(1, base + RECOVERY_PER_YEAR * (grade - meta.textbookGrade))
  // 提前学：只有 >60 分的学生，随提前学期数线性衰减，最多提前 6 个学期
  const semestersAhead = (meta.textbookGrade - grade) * 2 - 1
  if (semestersAhead > 6) return 0
  return Math.max(0, AHEAD_PER_SEMESTER * Math.max(0, (score - 60) / 40) * (1 - (semestersAhead - 1) / 6))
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
        guess: 0,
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

/** 剑桥各水平词表外的高频词底子强度：越高水平接触的一般词汇越多。 */
const CAM_BASELINE: Record<string, number> = {
  j1: 0.05,
  j2: 0.07,
  j3: 0.09,
  ket: 0.12,
  pet: 0.16,
  fce: 0.2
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
  // FCE 代理＝PET + 知语 B2 + 高考词表（国内 FCE 考生普遍学过高中英语）
  const fce = unionSets(pet, b('zhiyu-b2'), b('gaokao'))

  const seeds: Seed[] = []
  const addLevel = (levelId: string, levelLabel: string, lower: Set<string>, all: Set<string>, own: number, lowerP: number) => {
    const ownSet = new Set<string>()
    for (const w of all) if (!lower.has(w)) ownSet.add(w)
    const g = CAM_BASELINE[levelId]
    seeds.push({
      id: `cam-${levelId}`,
      route: 'cambridge',
      group: levelLabel,
      label: levelLabel,
      prob: (word: string, meta: WordMeta) =>
        Math.max(lower.has(word) ? lowerP : ownSet.has(word) ? own : 0, baselineProb(meta.freqRank, g)),
      guess: 0,
      model: `${levelLabel}（当前级 ${Math.round(own * 100)}%，低级别 ${Math.round(lowerP * 100)}%，高频底子 g=${g}）`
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
      const g = CAM_BASELINE[levelId]
      seeds.push({
        id: `cam-${levelId}-${gradeId}`,
        route: 'cambridge',
        group: levelLabel,
        label: `${levelLabel} ${gradeLabel}`,
        prob: (word: string, meta: WordMeta) =>
          Math.max(
            lower.has(word) ? mastery.lower : all.has(word) && !lower.has(word) ? mastery.own : 0,
            baselineProb(meta.freqRank, g)
          ),
        guess: 0,
        model: `${levelLabel} ${gradeLabel}（当前级 ${Math.round(mastery.own * 100)}%，低级别 ${Math.round(mastery.lower * 100)}%，高频底子 g=${g}）`
      })
    }
  }
  return seeds
}

/** 国内考试路线：教材基础（按年级+得分）+ 备考词表掌握率 + 高频底子。 */
function examSeeds(poolWords: readonly VstPoolWord[]): Seed[] {
  const books = bookWordSets()
  const keep = (set: Set<string>) => {
    const out = new Set<string>()
    for (const w of poolWords) if (set.has(w.word)) out.add(w.word)
    return out
  }
  const b = (code: string) => keep(books.get(code) ?? new Set())
  const zk = b('zhongkao')
  const gk = b('gaokao')
  const c4 = b('cet4')
  const c6 = b('cet6')

  const profiles: Array<{ id: string; label: string; grade: number; score: number; ownSet: Set<string>; own: number; g: number }> = [
    { id: 'exam-zk', label: '中考备考', grade: 9, score: 90, ownSet: zk, own: 0.9, g: 0.12 },
    { id: 'exam-gk', label: '高考备考', grade: 12, score: 85, ownSet: gk, own: 0.85, g: 0.16 },
    { id: 'exam-cet4', label: '四级备考', grade: 12, score: 85, ownSet: c4, own: 0.8, g: 0.18 },
    { id: 'exam-cet6', label: '六级备考', grade: 12, score: 85, ownSet: c6, own: 0.7, g: 0.2 }
  ]
  return profiles.map(profile => ({
    id: profile.id,
    route: 'exam' as const,
    group: profile.label.replace('备考', ''),
    label: profile.label,
    prob: (word: string, meta: WordMeta) =>
      Math.max(
        k12Probability(meta, profile.grade, profile.score),
        profile.ownSet.has(word) ? profile.own : 0,
        baselineProb(meta.freqRank, profile.g)
      ),
    guess: 0,
    model: `${profile.label}（教材 ${profile.grade} 年级 ${profile.score} 分，词表 ${Math.round(profile.own * 100)}%，高频底子 g=${profile.g}）`
  }))
}

/** 会猜的学生画像：认识率沿难度位置平滑下降（与估分模型同假设），不认识时按 guess 概率蒙 4 选 1。 */
function guessSeeds(): Seed[] {
  const make = (id: string, size: number, guess: number, honest: boolean): Seed => ({
    id,
    route: 'guess',
    group: honest ? '诚实画像' : '猜题画像',
    label: id,
    prob: (_word: string, _meta: WordMeta, pos: number) => 1 / (1 + Math.exp((pos + 0.5 - size) / 800)),
    guess,
    model: `认识 ${size} 词，${honest ? '不认识就选不认识' : `不认识也蒙（${Math.round(guess * 100)}%）`}`
  })
  return [make('guess-1000', 1000, 0.8, false), make('honest-1000', 1000, 0, true), make('guess-3000', 3000, 0.8, false), make('honest-3000', 3000, 0, true), make('guess-6000', 6000, 0.8, false), make('honest-6000', 6000, 0, true)]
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
  guess: number,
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
    } else if (guess > 0 && rnd() < guess) {
      // 不认识也去蒙：4 选 1
      outcome = rnd() < 0.25 ? 'correct' : 'wrong'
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
    probs[i] = seed.prob(word, meta.get(word)!, i)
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
  const allSeeds = [...k12Seeds(), ...cambridgeSeeds(pool.words), ...examSeeds(pool.words), ...guessSeeds()]
  const seeds = allSeeds.filter(seed => options.route === 'all' || seed.route === options.route)

  const orderings: Ordering[] = []
  if (options.orders.includes('current')) orderings.push(buildCurrentOrdering(pool.words))
  if (options.orders.includes('blend')) orderings.push(buildBlendOrdering(pool.words, meta))
  if (options.orders.includes('curriculum')) orderings.push(buildCurriculumOrdering(pool.words, meta))
  if (options.orders.includes('textbook')) orderings.push(buildTextbookOrdering(pool.words, meta))
  if (options.orders.includes('freq50k')) {
    orderings.push(buildFreq50kOrdering(pool.words, meta, loadFreq50kRanks()))
  }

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
    for (let i = 0; i < pool.words.length; i++) sum += seed.prob(pool.words[i].word, meta.get(pool.words[i].word)!, i)
    trueVocab.set(seed, sum)
  }

  const summaries: Record<string, { bias: number; mae: number; medianAbs: number; questions: number; qMedian: number; qP90: number }> = {}
  const model: VstModelOptions = {
    ...(MODEL_PRESETS[options.floors] ?? {}),
    ...(options.beyondEstimate != null ? { beyondEstimate: options.beyondEstimate } : {}),
    ...(options.pick ? { select: options.pick } : {})
  }
  const beyondLabel = options.beyondEstimate == null ? '默认' : `固定 ${options.beyondEstimate}`
  const ROUTES = ['k12', 'cambridge', 'exam', 'guess'] as const
  const ROUTE_LABEL: Record<string, string> = { k12: 'K12', cambridge: 'Cambridge', exam: '国内考试', guess: '猜题画像' }

  for (const ordering of orderings) {
    for (const selection of options.selections) {
      const selectLabel = selection === 'fine' ? '细层抽题（0–1000 每 100 词）' : '粗层抽题（现行）'
      const stopLabel =
        options.stop === 'relative'
          ? '相对停止（低分 sd≤150～400，最多 100 题）'
          : options.stop === 'moderate'
            ? '适度停止（低分 sd≤250～400，最多 80 题）'
            : '现行停止（sd≤400，最多 80 题）'
      console.log(`\n════════ 排序：${ordering.id} · ${selectLabel} · ${stopLabel} · floor=${options.floors} · beyond=${beyondLabel} ════════`)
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
          runs.push(simulateOneTest(ordering, probs, seed.guess, rnd, selection, options.stop, model, trace))
        }
        reports.push({ seed, trueVocab: trueVocab.get(seed)!, runs })
      }

      for (const route of ROUTES) {
        const subset = reports.filter(r => r.seed.route === route)
        if (!subset.length) continue
        const errors = subset.flatMap(r => r.runs.map(x => x.score - r.trueVocab))
        const absErrors = errors.map(Math.abs)
        const questions = subset.flatMap(r => r.runs.map(x => x.questions))
        const bias = errors.reduce((a, b) => a + b, 0) / errors.length
        const mae = absErrors.reduce((a, b) => a + b, 0) / absErrors.length
        const med = median(absErrors)
        const avgQ = questions.reduce((a, b) => a + b, 0) / questions.length
        const qSorted = [...questions].sort((a, b) => a - b)
        const qMedian = qSorted[Math.floor(qSorted.length / 2)]
        const qP90 = qSorted[Math.floor(qSorted.length * 0.9)]
        summaries[`${ordering.id}:${selection}:${route}`] = { bias, mae, medianAbs: med, questions: avgQ, qMedian, qP90 }
        console.log(
          `  ${ROUTE_LABEL[route]}：偏置 ${fmt(bias, 0)}，MAE ${fmt(mae, 0)}，中位绝对误差 ${fmt(med, 0)}，题数均 ${fmt(avgQ, 1)} / 中位 ${qMedian} / P90 ${qP90}（${subset.length} 个种子 × ${options.runs} 次）`
        )
      }

      if (options.detail) {
        for (const route of ROUTES) {
          const subset = reports.filter(r => r.seed.route === route)
          if (!subset.length) continue
          console.log(`\n  ── ${ROUTE_LABEL[route]} 明细 ──`)
          for (const r of subset) {
            const scores = r.runs.map(x => x.score)
            const meanScore = scores.reduce((a, b) => a + b, 0) / scores.length
            const err = meanScore - r.trueVocab
            const sd = Math.sqrt(scores.reduce((a, b) => a + (b - meanScore) ** 2, 0) / Math.max(1, scores.length))
            const avgQ = r.runs.reduce((a, b) => a + b.questions, 0) / r.runs.length
            console.log(
              `    ${r.seed.label.padEnd(14)} 真实 ${String(Math.round(r.trueVocab)).padStart(5)}  估计 ${String(Math.round(meanScore)).padStart(5)}  误差 ${String(Math.round(err)).padStart(6)} ± ${String(Math.round(sd)).padStart(4)}  题数 ${avgQ.toFixed(1)}`
            )
          }
        }
      }
      console.log('')
    }
  }

  if (orderings.length * options.selections.length > 1) {
    console.log('════════ 汇总对比 ════════')
    for (const route of ROUTES) {
      console.log(`${ROUTE_LABEL[route]}：`)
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
