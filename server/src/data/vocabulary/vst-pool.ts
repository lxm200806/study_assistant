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
 * 教材词按年级学期（小学一上…高中选必四）严格排前面，非教材词按课内阶段（中高考/四六级词表）+ 词频排。
 * 学生按课本顺序认识词，教材序在前比「词频+课本进度平均」估分更准（测试机器人结论）；
 * 只按词频会把 pencil、kite 这类小学词排到几千名以后。
 * 课本进度只认课本和中高考、四六级词表；国际分级标签里混着 plumbing 这类偏难词，不用。
 *
 * 剔除三类：人名；中文释义里直接出现英文原词（等于泄题）；was、cars 这类纯变形（避免重复计数）。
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
  /** 第一次出现在哪个课本：小学 1、初中 2、高中 3；不在课本为 null */
  textbook: 1 | 2 | 3 | null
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
  /** 没计入题库的纯变形 → 原形（was → be） */
  forms: Map<string, string>
  /** 人名，阅读分析时不算生词 */
  names: Set<string>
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

export function textbookOf(levels: string[] | undefined): 1 | 2 | 3 | null {
  if (levels?.some(level => level.startsWith('小学'))) return 1
  if (levels?.some(level => level.startsWith('初中'))) return 2
  if (levels?.some(level => level.startsWith('高中'))) return 3
  return null
}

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
export function textbookOrdinalOf(label: string): number | null {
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

/** 词条最早的教材学期序号（难度排序用）；没有细分标签时按学段起点（小学 1、初中 13、高中 19）。 */
export function earliestTextbookOrdinal(levels: string[] | undefined): number | null {
  let best: number | null = null
  for (const label of levels ?? []) {
    const ordinal = textbookOrdinalOf(label)
    if (ordinal != null && (best == null || ordinal < best)) best = ordinal
  }
  if (best != null) return best
  if (levels?.some(level => level.startsWith('小学'))) return 1
  if (levels?.some(level => level.startsWith('初中'))) return 13
  if (levels?.some(level => level.startsWith('高中'))) return 19
  return null
}

/** 难度排序用的课本进度：小学 1、初中/中考 2、高中/高考 3、四级 4、六级 5、其他 6。 */
export function curriculumStage(levels: string[] | undefined, lists: string[]): number {
  const textbook = textbookOf(levels)
  if (textbook === 1) return 1
  if (textbook === 2 || lists.includes('zhongkao')) return 2
  if (textbook === 3 || lists.includes('gaokao')) return 3
  if (lists.includes('cet4')) return 4
  if (lists.includes('cet6')) return 5
  return 6
}
const PERSON_NAME = /人名|男子名|女子名|姓氏/

function themeOf(topic: string | undefined): VstThemeId | null {
  if (!topic || coarseTheme(topic).id === 'other') return null
  return VST_THEMES.find(theme => (theme.topics as readonly string[]).includes(topic))?.id ?? null
}

interface Candidate extends VstPoolWord {
  rank: number
  stage: number
  /** 教材学期序号（难度排序：教材词按年级学期严格在前） */
  textbookOrdinal: number | null
  lemma: string
}

const VERB_OR_DEGREE_NOTE = /过去式|过去分词|现在分词|第三人称|比较级|最高级/

/** 释义的第一个义项，去掉括号说明。 */
const headGloss = (meaning: string) => meaning.replace(/（[^）]*）|\([^)]*\)/g, '').split(/[；，,。;]/)[0].trim()

/**
 * 是不是原形的纯变形：释义写明是过去式、比较级等，或者是意思和原形一样的复数。
 * interesting、savings、glasses 这类有自己意思的词要单独记，保留。
 */
function isPlainForm(item: Candidate, base: Candidate | undefined): boolean {
  if (!base || base.word === item.word) return false
  if (VERB_OR_DEGREE_NOTE.test(item.meaningZh)) return true
  const plural = item.word === `${base.word}s` || item.word === `${base.word}es`
  return plural && headGloss(item.meaningZh) === headGloss(base.meaningZh)
}

function candidateOf(word: string, entry: WordEnrichment | undefined): Candidate | null {
  const band = entry?.freq?.band
  if (!entry || !(band === 'unranked' || Number.isInteger(Number(band)))) return null
  const meaningZh = String(entry.meaningZh || '').trim()
  if (!meaningZh || PERSON_NAME.test(meaningZh)) return null
  if (word.length > 2 && meaningZh.toLowerCase().includes(word)) return null
  const rank = Number(entry.freq?.rank)
  const lists = VST_EXAM_LISTS.map(list => list.code).filter(code => entry.bookCodes?.includes(code))
  return {
    word,
    meaningZh,
    posClasses: posClassesOf(entry.pos),
    audio: entry.pronunciation?.wordAudio || entry.audio?.us || null,
    rank: rank > 0 ? rank : Number.MAX_SAFE_INTEGER,
    textbook: textbookOf(entry.bookLevels),
    stage: curriculumStage(entry.bookLevels, lists),
    textbookOrdinal: earliestTextbookOrdinal(entry.bookLevels),
    lemma: String(entry.lemma || ''),
    theme: themeOf(entry.topic),
    lists
  }
}

/** 扫描目录内全部分片构建抽样池（导出供测试注入目录）。 */
export function buildVstPool(dir: string): VstPool {
  const candidates: Candidate[] = []
  const names = new Set<string>()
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
        if (PERSON_NAME.test(String(entry?.meaningZh || ''))) names.add(word)
        const candidate = candidateOf(word, entry)
        if (candidate) candidates.push(candidate)
      }
    }
  }

  const bySpelling = new Map(candidates.map(item => [item.word, item]))
  const forms = new Map<string, string>()
  const counted = candidates.filter(item => {
    if (!isPlainForm(item, bySpelling.get(item.lemma))) return true
    forms.set(item.word, item.lemma)
    return false
  })

  const byWord = (a: Candidate, b: Candidate) => (a.word < b.word ? -1 : 1)
  const byFrequency = (a: Candidate, b: Candidate) => a.rank - b.rank || byWord(a, b)
  // 教材词按年级学期严格排前面（K12 学生按课本顺序认识词），非教材词按课内阶段 + 词频排。
  const words: VstPoolWord[] = [...counted]
    .sort(
      (a, b) =>
        (a.textbookOrdinal ?? Number.MAX_SAFE_INTEGER) - (b.textbookOrdinal ?? Number.MAX_SAFE_INTEGER) ||
        a.stage - b.stage ||
        byFrequency(a, b)
    )
    .map(({ rank: _rank, stage: _stage, textbookOrdinal: _ordinal, lemma: _lemma, ...word }) => word)

  return { words, positions: new Map(words.map((item, index) => [item.word, index])), forms, names }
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