import fs from 'node:fs'
import path from 'node:path'
import { ENGLISH_RUNTIME } from '../paths'
import { clearSyllableCache, lookupSyllableOverride } from './syllables'

/**
 * 词条扩展数据（自定义结构，字段名与任何外部词库无关）。
 * 按首字母分片：runtime/english/enrichment/{a-z,_}.json。
 */
export type WordFormKind =
  | 'plural'
  | 'thirdPerson'
  | 'presentParticiple'
  | 'past'
  | 'pastParticiple'
  | 'comparative'
  | 'superlative'
  | 'noun'
  | 'adjective'
  | 'adverb'
  | 'base'
  | 'verb'
  | 'other'

export interface WordFormGroup {
  kind: WordFormKind
  values: string[]
}

export interface WordPhrase {
  text: string
  meanings: string[]
}

export interface WordSyllables {
  /** 拼写分音节（如 ha-ppy） */
  spelling?: string
  /** 英式音标分音节 */
  uk?: string
  /** 美式音标分音节 */
  us?: string
}

export interface PronunciationClip {
  startMs: number
  durationMs: number
}

export interface PhonemeAudio {
  symbol: string
  /** 相对音频包根目录的文件路径（如 phonemes/40.mp3） */
  audio: string
  /** 该音素对应原词中的字母下标（0 起） */
  letterIndexes?: number[]
}

export interface WordPronunciation {
  /** 正常语速单词音频（相对音频包根目录） */
  wordAudio?: string
  /** 慢读音频（相对音频包根目录） */
  slowAudio?: string
  /** 与音节顺序一一对应的慢读片段 */
  syllableClips?: PronunciationClip[]
  /** 可逐音点击的音素 */
  phonemes?: PhonemeAudio[]
}

// ── 词书全字段扩展（merge_enrichment 透传，服务端超集响应） ──

export interface WordMeaningEntry {
  pos?: string
  zh?: string
  en?: string | null
}

export interface WordExampleEntry {
  en: string
  zh?: string
  role?: string
  source?: string
}

export interface WordPhonetic {
  /** 英式整词音标 */
  uk?: string
  /** 美式整词音标 */
  us?: string
  /** 词典源完整 IPA 串（可能含多变体） */
  g?: string
}

export interface WordFreqSource {
  rank?: number
  count?: number
}

export interface WordFreq {
  /** 采用排名（subtlex → norvig → google 优先链） */
  rank?: number
  /** 频率带：1–5 / phrase / unranked */
  band?: string
  subtlex?: WordFreqSource
  google10k?: WordFreqSource
  google20k?: WordFreqSource
  norvig?: WordFreqSource
  openepdRarity?: number
}

/** all_words 音频库相对路径（voice 分目录，供真人音频包部署，非当前 flat 包）。 */
export interface WordAudioPaths {
  us?: string
  uk?: string
  usV9?: string
  ukV9?: string
  splitUs?: string
  splitUk?: string
  cn?: string
  shagua?: string
}

export interface WordEnrichment {
  wordForms?: WordFormGroup[]
  phrases?: WordPhrase[]
  syllables?: WordSyllables | null
  pronunciation?: WordPronunciation | null
  // ── 词书全字段扩展 ──
  display?: string
  /** 收录该词的词书 code 列表 */
  bookCodes?: string[]
  /** 词书自带级别（A1/CET-4/小学三上…） */
  bookLevels?: string[]
  meanings?: WordMeaningEntry[]
  pos?: string[]
  meaningZh?: string
  meaningEn?: string
  meaningEnSource?: string
  phonetic?: WordPhonetic
  /** 音节类型（closed/open/r-controlled…，来自 syllable bank） */
  syllableTypes?: string[]
  syllablePattern?: string
  examples?: WordExampleEntry[]
  /** 词源记忆法（superwords y_story） */
  story?: string
  /** CEFR 级别（senses） */
  level?: string
  topic?: string
  freq?: WordFreq
  lemma?: string
  family?: string
  familyRelation?: string
  audio?: WordAudioPaths
  /** 各字段来源（senses/superwords/imsingee/pyphen…） */
  provenance?: Record<string, string>
}

export interface WordFormGroupView extends WordFormGroup {
  label: string
}

export interface WordEnrichmentView {
  wordForms: WordFormGroupView[]
  phrases: WordPhrase[]
  syllables: WordSyllables | null
  pronunciation: WordPronunciation | null
}

/** /vocab/enrichment/:word 响应：完整词条超集，四个视图键恒在（旧客户端兼容）。 */
export interface WordEnrichmentFullView extends WordEnrichment {
  wordForms: WordFormGroup[]
  phrases: WordPhrase[]
  syllables: WordSyllables | null
  pronunciation: WordPronunciation | null
}

export const WORD_FORM_LABELS: Record<WordFormKind, string> = {
  plural: '复数',
  thirdPerson: '第三人称单数',
  presentParticiple: '现在分词',
  past: '过去式',
  pastParticiple: '过去分词',
  comparative: '比较级',
  superlative: '最高级',
  noun: '名词',
  adjective: '形容词',
  adverb: '副词',
  base: '原形',
  verb: '动词',
  other: '其他'
}

const ENRICHMENT_DIR = path.join(ENGLISH_RUNTIME, 'enrichment')
const shardCache = new Map<string, Record<string, WordEnrichment>>()

function normalizeWord(word: string): string {
  return String(word ?? '').trim().toLowerCase()
}

export function enrichmentShardKey(word: string): string {
  const first = normalizeWord(word).charAt(0)
  return first >= 'a' && first <= 'z' ? first : '_'
}

function loadShard(shard: string): Record<string, WordEnrichment> {
  const cached = shardCache.get(shard)
  if (cached) return cached
  const file = path.join(ENRICHMENT_DIR, `${shard}.json`)
  let data: Record<string, WordEnrichment> = {}
  if (fs.existsSync(file)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        data = parsed as Record<string, WordEnrichment>
      }
    } catch {
      data = {}
    }
  }
  shardCache.set(shard, data)
  return data
}

export function clearWordEnrichmentCache(): void {
  shardCache.clear()
  clearSyllableCache()
}

export function lookupWordEnrichment(word: string): WordEnrichment | undefined {
  const key = normalizeWord(word)
  if (!key) return undefined
  const base = loadShard(enrichmentShardKey(key))[key]
  const manual = lookupSyllableOverride(key)
  if (!manual) return base
  const baseSyllables = base?.syllables
  return {
    ...(base || {}),
    syllables: {
      ...(baseSyllables || {}),
      spelling: manual.syllables,
      uk: manual.phonetic,
      us: baseSyllables?.us || manual.phonetic
    }
  }
}

export function toWordEnrichmentView(entry: WordEnrichment | undefined): WordEnrichmentView | null {
  if (!entry) return null
  const wordForms = (entry.wordForms || [])
    .filter(group => group && Array.isArray(group.values) && group.values.length > 0)
    .map(group => ({
      kind: group.kind,
      label: WORD_FORM_LABELS[group.kind] || WORD_FORM_LABELS.other,
      values: [...group.values]
    }))
  const phrases = (entry.phrases || []).filter(item => item && item.text)
  const syllables =
    entry.syllables && (entry.syllables.spelling || entry.syllables.uk || entry.syllables.us)
      ? entry.syllables
      : null
  const pronunciation = entry.pronunciation || null
  if (!wordForms.length && !phrases.length && !syllables && !pronunciation) return null
  return { wordForms, phrases, syllables, pronunciation }
}

/**
 * 完整词条视图：旧契约四字段恒在（缺省补空），新字段（meaningZh/examples/freq…）
 * 原样透传。接口用它替代 toWordEnrichmentView，响应为旧视图的超集。
 */
export function toWordEnrichmentFullView(
  entry: WordEnrichment | undefined | null
): WordEnrichmentFullView | null {
  if (!entry) return null
  return {
    ...entry,
    wordForms: entry.wordForms ?? [],
    phrases: entry.phrases ?? [],
    syllables: entry.syllables ?? null,
    pronunciation: entry.pronunciation ?? null
  }
}
