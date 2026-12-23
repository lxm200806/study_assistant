import fs from 'node:fs'
import path from 'node:path'
import { ENGLISH_RUNTIME } from '../paths'
import type { WordEnrichment } from './enrichment'

/**
 * VST 频率带抽样池（方案 §4.2/§4.3）。
 *
 * 数据源＝合并后的 enrichment 分片（runtime/english/enrichment/*.json）：
 * - freq.band ∈ 1–5 入池；band=unranked（无排名）按 §4.2 归入 band 5；
 * - band=phrase（短语）与无 freq 的旧基底词条不入池——只测单音词；
 * - meaningZh 为空的词条剔除（题目正确选项与干扰项都取自池内中文释义）。
 *
 * 运行时扫描 + 进程内缓存，enrichment 更新后重启即生效，无独立构建产物。
 */

/** 频率带：1＝≤1,000 … 5＝>10,000 或无排名。 */
export type VstBand = 1 | 2 | 3 | 4 | 5

export const VST_BANDS: readonly VstBand[] = [1, 2, 3, 4, 5]

export interface VstPoolWord {
  /** 分片键（全小写；与 zy_cf_vocabulary.word 原文一致） */
  word: string
  /** 中文释义（题目正确选项） */
  meaningZh: string
  /** 粗粒度词性类（n/v/adj/adv/other），干扰项优先同带同类 */
  posClasses: string[]
  /** 真人音频相对路径（flat 包 wordAudio 优先，voice 包 audio.us 兜底）；null → 客户端 TTS */
  audio: string | null
}

export interface VstPool {
  /** 各带可用词数（估分 Σ(带词数 × 带答对率) 的分母） */
  bandSizes: Record<VstBand, number>
  words: Record<VstBand, VstPoolWord[]>
}

/** 词性标签 → 粗类：vt./vi./aux. 并入 v；其余（prep/conj/pron/num…）归 other。 */
const POS_CLASS_MAP: Record<string, string> = {
  n: 'n',
  noun: 'n',
  v: 'v',
  vt: 'v',
  vi: 'v',
  verb: 'v',
  aux: 'v',
  'v.aux': 'v',
  adj: 'adj',
  a: 'adj',
  adjective: 'adj',
  adv: 'adv',
  adverb: 'adv'
}

export function posClassOf(raw: string): string {
  const p = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\.+$/, '')
    .replace(/\s+/g, '')
  if (!p) return 'other'
  return POS_CLASS_MAP[p] || 'other'
}

/** 词条的粗词性类列表（去重；空 → ['other']，保证干扰项匹配始终有类可谈）。 */
export function posClassesOf(pos: string[] | undefined): string[] {
  const out: string[] = []
  for (const raw of pos || []) {
    const c = posClassOf(raw)
    if (!out.includes(c)) out.push(c)
  }
  return out.length ? out : ['other']
}

function bandOf(entry: WordEnrichment | undefined): VstBand | null {
  const raw = entry?.freq?.band
  if (raw === 'unranked') return 5
  const n = Number(raw)
  return Number.isInteger(n) && n >= 1 && n <= 5 ? (n as VstBand) : null
}

/** 扫描目录内全部分片构建抽样池（导出供测试注入目录）。 */
export function buildVstPool(dir: string): VstPool {
  const words: Record<VstBand, VstPoolWord[]> = { 1: [], 2: [], 3: [], 4: [], 5: [] }
  if (fs.existsSync(dir)) {
    const files = fs
      .readdirSync(dir)
      .filter(f => /^[a-z_]\.json$/.test(f))
      .sort()
    for (const file of files) {
      let data: Record<string, WordEnrichment> = {}
      try {
        const parsed: unknown = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf-8'))
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          data = parsed as Record<string, WordEnrichment>
        }
      } catch {
        continue
      }
      for (const [word, entry] of Object.entries(data)) {
        const band = bandOf(entry)
        if (!band) continue
        const meaningZh = String(entry?.meaningZh || '').trim()
        if (!meaningZh) continue
        words[band].push({
          word,
          meaningZh,
          posClasses: posClassesOf(entry?.pos),
          audio: entry?.pronunciation?.wordAudio || entry?.audio?.us || null
        })
      }
    }
  }
  const bandSizes = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } as Record<VstBand, number>
  for (const band of VST_BANDS) {
    words[band].sort((a, b) => (a.word < b.word ? -1 : a.word > b.word ? 1 : 0))
    bandSizes[band] = words[band].length
  }
  return { bandSizes, words }
}

const ENRICHMENT_DIR = path.join(ENGLISH_RUNTIME, 'enrichment')
let poolCache: VstPool | null = null

/** 进程内缓存的默认抽样池（首次调用扫描 27 个分片，约 1–2 秒）。 */
export function loadVstPool(): VstPool {
  if (!poolCache) poolCache = buildVstPool(ENRICHMENT_DIR)
  return poolCache
}

export function clearVstPoolCache(): void {
  poolCache = null
}