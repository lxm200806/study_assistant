import fs from 'node:fs'
import path from 'node:path'
import { coarseTheme } from '../taxonomy'
import { ENGLISH_RUNTIME } from '../paths'
import type { WordEnrichment } from './enrichment'

/**
 * 词汇量测试抽题池。
 *
 * 数据源＝enrichment 分片（runtime/english/enrichment/*.json）里带 freq 的单词（短语和无词频的不测）。
 * words 按难度从易到难排好序，下标就是难度位置：词汇量 N 约等于认识前 N 个词。
 * 难度＝词频名次与课本进度名次的平均。只按词频会把 pencil、kite 这类小学词排到几千名以后。
 *
 * 剔除两类坏题：人名；中文释义里直接出现英文原词（等于泄题）。
 */

/** 深度测试的 6 类主题。「科普」含自然、科学、科技、环境、健康，动物植物归在里面。 */
export const VST_THEMES = [
  { id: 'life', label: '生活', topics: ['daily', 'city', 'travel'] },
  { id: 'study', label: '学习', topics: ['education', 'work'] },
  { id: 'science', label: '科普', topics: ['nature', 'science', 'technology', 'environment', 'health'] },
  { id: 'society', label: '社会', topics: ['society', 'government', 'economy', 'history', 'media'] },
  { id: 'culture', label: '文体', topics: ['arts', 'sport'] },
  { id: 'mind', label: '情感思维', topics: ['emotion', 'thinking'] }
] as const

export type VstThemeId = (typeof VST_THEMES)[number]['id']

/** 考试词表＝同名词书；顺序就是建议的学习顺序。 */
export const VST_EXAM_LISTS = [
  { code: 'zhongkao', label: '中考' },
  { code: 'mse-ket', label: 'KET' },
  { code: 'gaokao', label: '高考' },
  { code: 'mse-pet', label: 'PET' },
  { code: 'cet4', label: '四级' },
  { code: 'cet6', label: '六级' }
] as const

export interface VstPoolWord {
  /** 分片键（全小写；与 zy_cf_vocabulary.word 原文一致） */
  word: string
  /** 中文释义（题目正确选项） */
  meaningZh: string
  /** 粗粒度词性类（n/v/adj/adv/other），干扰项优先同类 */
  posClasses: string[]
  /** 真人音频相对路径（flat 包 wordAudio 优先，voice 包 audio.us 兜底）；null → 客户端 TTS */
  audio: string | null
  /** 课本阶段：小学 1、初中 2、高中 3、四级 4、六级 5、其他 6 */
  stage: number
  /** 没有主题标签时为 null */
  theme: VstThemeId | null
  /** 收录它的考试词表 */
  lists: string[]
}

export interface VstPool {
  /** 按难度从易到难 */
  words: VstPoolWord[]
  /** 单词 → 难度位置（words 下标） */
  positions: Map<string, number>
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

/** 课本进度：小学 1、初中 2、高中 3、四级 4、六级 5、其余 6；取词出现过的最早阶段。 */
export function curriculumStage(levels: string[] | undefined): number {
  let stage = 6
  for (const level of levels || []) {
    if (level.startsWith('小学') || level === 'A1') stage = Math.min(stage, 1)
    else if (level.startsWith('初中') || level === 'A2') stage = Math.min(stage, 2)
    else if (level.startsWith('高中') || level === 'B1') stage = Math.min(stage, 3)
    else if (level === 'CET-4' || level === 'B2') stage = Math.min(stage, 4)
    else if (level === 'CET-6' || level === 'C1') stage = Math.min(stage, 5)
  }
  return stage
}

const PERSON_NAME = /人名|男子名|女子名|姓氏/

function themeOf(topic: string | undefined): VstThemeId | null {
  if (!topic || coarseTheme(topic).id === 'other') return null
  return VST_THEMES.find(theme => (theme.topics as readonly string[]).includes(topic))?.id ?? null
}

interface Candidate extends VstPoolWord {
  rank: number
}

function candidateOf(word: string, entry: WordEnrichment | undefined): Candidate | null {
  const band = entry?.freq?.band
  if (!entry || !(band === 'unranked' || Number.isInteger(Number(band)))) return null
  const meaningZh = String(entry.meaningZh || '').trim()
  if (!meaningZh || PERSON_NAME.test(meaningZh)) return null
  if (word.length > 2 && meaningZh.toLowerCase().includes(word)) return null
  const rank = Number(entry.freq?.rank)
  return {
    word,
    meaningZh,
    posClasses: posClassesOf(entry.pos),
    audio: entry.pronunciation?.wordAudio || entry.audio?.us || null,
    rank: rank > 0 ? rank : Number.MAX_SAFE_INTEGER,
    stage: curriculumStage(entry.bookLevels),
    theme: themeOf(entry.topic),
    lists: VST_EXAM_LISTS.map(list => list.code).filter(code => entry.bookCodes?.includes(code))
  }
}

/** 扫描目录内全部分片构建抽样池（导出供测试注入目录）。 */
export function buildVstPool(dir: string): VstPool {
  const candidates: Candidate[] = []
  if (fs.existsSync(dir)) {
    for (const file of fs.readdirSync(dir).filter(f => /^[a-z_]\.json$/.test(f)).sort()) {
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
        const candidate = candidateOf(word, entry)
        if (candidate) candidates.push(candidate)
      }
    }
  }

  const byWord = (a: Candidate, b: Candidate) => (a.word < b.word ? -1 : 1)
  const byFrequency = (a: Candidate, b: Candidate) => a.rank - b.rank || byWord(a, b)
  const frequencyOrder = [...candidates].sort(byFrequency)
  const bookOrder = [...candidates].sort((a, b) => a.stage - b.stage || byFrequency(a, b))
  const score = new Map<string, number>()
  for (const order of [frequencyOrder, bookOrder]) {
    order.forEach((item, index) => score.set(item.word, (score.get(item.word) ?? 0) + index))
  }
  const words: VstPoolWord[] = frequencyOrder
    .sort((a, b) => score.get(a.word)! - score.get(b.word)! || byFrequency(a, b))
    .map(({ rank: _rank, ...word }) => word)

  return { words, positions: new Map(words.map((item, index) => [item.word, index])) }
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