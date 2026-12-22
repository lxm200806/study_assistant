#!/usr/bin/env ts-node
/**
 * 从 zhiyuwords.sqlite + assets/audio_new 生成项目自定义结构的词条扩展数据：
 *   server/data/runtime/english/enrichment/{a-z,_}.json
 *   词形变化 wordForms / 常用短语 phrases / 音节 syllables / 发音 pronunciation
 *
 * 另外支持 --fill-english：只补全局词典里缺失的英文释义（已有英文释义不覆盖）。
 *
 * 注意：SQLite 的列只在这里读取并转换，运行时/接口/前端全部使用自定义字段名。
 *
 * 用法（在 server/ 下）：
 *   npm run sqlite:enrich
 *   npm run sqlite:enrich -- --fill-english
 */
import fs from 'fs'
import path from 'path'
import { ENGLISH_BUILD, ENGLISH_DOWNLOADS, ENGLISH_RUNTIME } from '../../src/data/paths'
import {
  clearSensesCache,
  loadSourceSenses,
  saveGlobalSenseShards
} from '../../src/data/vocabulary/senses'
import {
  enrichmentShardKey,
  type PhonemeAudio,
  type PronunciationClip,
  type WordEnrichment,
  type WordFormGroup,
  type WordFormKind,
  type WordPhrase,
  type WordPronunciation,
  type WordSyllables
} from '../../src/data/vocabulary/enrichment'

const OUT_DIR = path.join(ENGLISH_RUNTIME, 'enrichment')
const AUDIO_NEW_DIR = path.resolve(__dirname, '../../../assets/audio_new')
const AUDIO_MANIFEST_PATH = path.join(AUDIO_NEW_DIR, 'manifest.json')
const MAX_PHRASES = 12
const SQLITE_CANDIDATES = [
  path.join(ENGLISH_BUILD, 'zhiyuwords.sqlite'),
  path.join(ENGLISH_DOWNLOADS, 'dictionary', 'zhiyuwords.sqlite')
]

type SqlRow = Record<string, unknown>

interface DbStatement {
  all(...params: unknown[]): SqlRow[]
  get(...params: unknown[]): SqlRow | undefined
}

interface Db {
  prepare(sql: string): DbStatement
  close(): void
}

interface SourceRow {
  word: string
  forms: unknown
  syllables: unknown
  phrases: unknown
  timing: unknown
  phonics: unknown
}

interface PhonicsPosition {
  sound: string
  letterIndexes: number[]
}

interface AudioManifestEntry {
  word?: unknown
  status?: unknown
  word_audio?: { file?: unknown } | null
  split_audio?: { file?: unknown } | null
  phonemes?: unknown
}

const FORM_KIND_BY_LABEL: Record<string, WordFormKind> = {
  复数: 'plural',
  第三人称单数: 'thirdPerson',
  现在分词: 'presentParticiple',
  过去式: 'past',
  过去分词: 'pastParticiple',
  比较级: 'comparative',
  最高级: 'superlative',
  名词: 'noun',
  形容词: 'adjective',
  副词: 'adverb',
  原型: 'base',
  动词: 'verb'
}

function stripHtml(text: string): string {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

function parseForms(raw: unknown): WordFormGroup[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const byKind = new Map<WordFormKind, string[]>()
  for (const item of parsed) {
    if (typeof item !== 'string') continue
    const index = item.indexOf(':')
    if (index <= 0) continue
    const label = item.slice(0, index).trim()
    const value = item.slice(index + 1).trim()
    if (!label || !value) continue
    const kind = FORM_KIND_BY_LABEL[label] || 'other'
    const list = byKind.get(kind) || []
    if (!list.includes(value)) list.push(value)
    byKind.set(kind, list)
  }
  return [...byKind.entries()].map(([kind, values]) => ({ kind, values }))
}

function parseSyllables(raw: unknown): WordSyllables | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
  const record = parsed as Record<string, unknown>
  const pick = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
  const spelling = pick(record.ws) || pick(record.wk)
  const uk = pick(record.uk)
  const us = pick(record.us)
  if (!spelling && !uk && !us) return undefined
  return {
    ...(spelling ? { spelling } : {}),
    ...(uk ? { uk } : {}),
    ...(us ? { us } : {})
  }
}

function parsePhrases(raw: unknown): WordPhrase[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const out: WordPhrase[] = []
  const seen = new Set<string>()
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const text = String(record.phrase ?? '').trim()
    if (!text || seen.has(text.toLowerCase())) continue
    const meanings = Array.isArray(record.meanings)
      ? record.meanings
          .filter((meaning): meaning is string => typeof meaning === 'string')
          .map(meaning => meaning.trim())
          .filter(Boolean)
      : []
    seen.add(text.toLowerCase())
    out.push({ text, meanings })
    if (out.length >= MAX_PHRASES) break
  }
  return out
}

function loadAudioManifest(): Map<string, AudioManifestEntry> {
  const map = new Map<string, AudioManifestEntry>()
  if (!fs.existsSync(AUDIO_MANIFEST_PATH)) return map
  let parsed: unknown
  try {
    parsed = JSON.parse(fs.readFileSync(AUDIO_MANIFEST_PATH, 'utf-8'))
  } catch {
    return map
  }
  const words = parsed && typeof parsed === 'object' ? (parsed as { words?: unknown }).words : null
  if (!Array.isArray(words)) return map
  for (const item of words) {
    if (!item || typeof item !== 'object') continue
    const entry = item as AudioManifestEntry
    const word = String(entry.word ?? '').trim().toLowerCase()
    if (!word) continue
    const existing = map.get(word)
    if (!existing || (existing.status !== 'ok' && entry.status === 'ok')) {
      map.set(word, entry)
    }
  }
  return map
}

function normalizeComparable(text: string): string {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

interface TimingSegment {
  startMs: number
  durationMs: number
  text: string
}

function parseTimingSegments(raw: unknown): TimingSegment[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const out: TimingSegment[] = []
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const startMs = Number(record.s)
    const durationMs = Number(record.d)
    if (!Number.isFinite(startMs) || !Number.isFinite(durationMs)) continue
    out.push({
      startMs,
      durationMs,
      text: String(record.t ?? '')
    })
  }
  return out
}

function parseSyllableClips(
  timingRaw: unknown,
  word: string,
  spelling: string
): PronunciationClip[] {
  const segments = parseTimingSegments(timingRaw)
  if (!segments.length) return []
  const wordNorm = normalizeComparable(word)
  const middle = segments.filter(segment => normalizeComparable(segment.text) !== wordNorm)
  const parts = spelling
    .split('-')
    .map(part => normalizeComparable(part))
    .filter(Boolean)
  if (!parts.length || middle.length !== parts.length) return []
  return middle.map(segment => ({
    startMs: Math.max(0, Math.round(segment.startMs)),
    durationMs: Math.max(0, Math.round(segment.durationMs))
  }))
}

function normalizePhonemeSymbol(raw: unknown): string {
  const text = String(raw ?? '').trim()
  if (!text || text === 'null') return ''
  if (/^[.,'"]+$/.test(text)) return ''
  return text.replace(/_(?:front|back)$/i, '')
}

function parsePhonicsPositions(raw: unknown): PhonicsPosition[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const out: PhonicsPosition[] = []
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const sound = String(record.sound ?? '').trim()
    if (!sound) continue
    const letterIndexes = Array.isArray(record.position)
      ? record.position
          .map(value => Number(value))
          .filter(value => Number.isInteger(value) && value >= 0)
      : []
    out.push({ sound, letterIndexes })
  }
  return out
}

function normalizePhonemeSound(sound: string): string {
  return String(sound ?? '').replace(/_(?:front|back)$/i, '').trim()
}

function buildPronunciation(
  manifestEntry: AudioManifestEntry | undefined,
  timingRaw: unknown,
  phonicsRaw: unknown,
  word: string,
  spelling: string
): WordPronunciation | undefined {
  if (!manifestEntry) return undefined
  const wordAudio =
    manifestEntry.word_audio && typeof manifestEntry.word_audio.file === 'string'
      ? manifestEntry.word_audio.file.trim()
      : ''
  const slowAudio =
    manifestEntry.split_audio && typeof manifestEntry.split_audio.file === 'string'
      ? manifestEntry.split_audio.file.trim()
      : ''
  const phonemes: PhonemeAudio[] = []
  if (Array.isArray(manifestEntry.phonemes)) {
    for (const item of manifestEntry.phonemes) {
      if (!item || typeof item !== 'object') continue
      const record = item as Record<string, unknown>
      const symbol = normalizePhonemeSymbol(record.sound)
      const audio = String(record.file ?? '').trim()
      if (!symbol || !audio) continue
      phonemes.push({ symbol, audio })
    }
  }
  const phonics = parsePhonicsPositions(phonicsRaw)
  if (phonemes.length && phonics.length === phonemes.length) {
    const aligned = phonemes.every(
      (phoneme, index) =>
        normalizePhonemeSound(phoneme.symbol) === normalizePhonemeSound(phonics[index].sound)
    )
    if (aligned) {
      for (let i = 0; i < phonemes.length; i++) {
        if (phonics[i].letterIndexes.length > 0) {
          phonemes[i].letterIndexes = [...phonics[i].letterIndexes]
        }
      }
    }
  }
  const syllableClips = parseSyllableClips(timingRaw, word, spelling)
  const result: WordPronunciation = {}
  if (wordAudio) result.wordAudio = wordAudio
  if (slowAudio) result.slowAudio = slowAudio
  if (syllableClips.length) result.syllableClips = syllableClips
  if (phonemes.length) result.phonemes = phonemes
  return Object.keys(result).length ? result : undefined
}

function resolveSqlitePath(argv: string[]): string {
  const index = argv.indexOf('--sqlite')
  if (index >= 0 && argv[index + 1]) {
    const file = path.resolve(argv[index + 1])
    if (!fs.existsSync(file)) throw new Error(`找不到 SQLite 文件: ${file}`)
    return file
  }
  for (const candidate of SQLITE_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate
  }
  throw new Error(`找不到 zhiyuwords.sqlite，可用 --sqlite <path> 指定`)
}

function firstMeaningEn(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return ''
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return ''
  }
  const list = Array.isArray(parsed) ? parsed : [parsed]
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const wordMean = (item as Record<string, unknown>).wordMean
    if (!wordMean || typeof wordMean !== 'object') continue
    const mean = wordMean as Record<string, unknown>
    const text = stripHtml(String(mean.meaningEn ?? mean.meaningEnLabel ?? ''))
    if (text) return text
  }
  return ''
}

function main(): void {
  const argv = process.argv.slice(2).filter(arg => !arg.endsWith('.ts'))
  const fillEnglish = argv.includes('--fill-english')
  const sqlitePath = resolveSqlitePath(argv)

  clearSensesCache()
  const senses = loadSourceSenses()
  const senseWords = Object.keys(senses).sort()

  const { DatabaseSync } = require('node:sqlite') as {
    DatabaseSync: new (file: string, options?: { readOnly?: boolean }) => Db
  }
  const db = new DatabaseSync(sqlitePath, { readOnly: true })

  try {
    // 源列只在本脚本内部转换，输出结构全部使用项目自定义字段名。
    const sourceRows = db
      .prepare(
        'SELECT word, s_exchange, my_syllable, y_phrases, mySpeech_us_aria_split_syl, y_phonics FROM words'
      )
      .all() as unknown as Array<Record<string, unknown>>
    const byLower = new Map<string, SourceRow[]>()
    for (const row of sourceRows) {
      const word = String(row.word ?? '').trim()
      if (!word) continue
      const item: SourceRow = {
        word,
        forms: row.s_exchange,
        syllables: row.my_syllable,
        phrases: row.y_phrases,
        timing: row.mySpeech_us_aria_split_syl,
        phonics: row.y_phonics
      }
      const lower = word.toLowerCase()
      const list = byLower.get(lower)
      if (list) list.push(item)
      else byLower.set(lower, [item])
    }
    const lookupSource = (word: string): SourceRow | undefined => {
      const lower = word.trim().toLowerCase()
      const rows = byLower.get(lower)
      if (!rows || !rows.length) return undefined
      return rows.find(row => row.word === word) || rows.find(row => row.word === lower) || rows[0]
    }

    const audioManifest = loadAudioManifest()
    // 音频 manifest / SQLite 字段缺失时保留已有扩展数据（例如已有发音片段），避免重建时丢失。
    const previousEnrichment = new Map<string, WordEnrichment>()
    if (fs.existsSync(OUT_DIR)) {
      for (const name of fs.readdirSync(OUT_DIR).filter(item => item.endsWith('.json'))) {
        try {
          const data = JSON.parse(fs.readFileSync(path.join(OUT_DIR, name), 'utf-8')) as Record<
            string,
            WordEnrichment
          >
          for (const [word, entry] of Object.entries(data)) {
            if (entry && typeof entry === 'object') previousEnrichment.set(word, entry)
          }
        } catch {
          // ignore broken previous shard
        }
      }
    }
    const buckets = new Map<string, Record<string, WordEnrichment>>()
    const stats = { entries: 0, forms: 0, phrases: 0, syllables: 0, pronunciation: 0 }
    for (const word of senseWords) {
      const row = lookupSource(word)
      const manifestEntry = audioManifest.get(word.toLowerCase())
      const prev = previousEnrichment.get(word)
      if (!row && !manifestEntry && !prev) continue
      const freshForms = parseForms(row?.forms)
      const freshPhrases = parsePhrases(row?.phrases)
      const freshSyllables = parseSyllables(row?.syllables)
      const freshPronunciation = buildPronunciation(
        manifestEntry,
        row?.timing,
        row?.phonics,
        word,
        freshSyllables?.spelling || prev?.syllables?.spelling || ''
      )
      const wordForms = freshForms.length ? freshForms : prev?.wordForms ?? []
      const phrases = freshPhrases.length ? freshPhrases : prev?.phrases ?? []
      const syllables = freshSyllables ?? prev?.syllables
      const pronunciation = freshPronunciation ?? prev?.pronunciation
      if (!wordForms.length && !phrases.length && !syllables && !pronunciation) continue
      const entry: WordEnrichment = {}
      if (wordForms.length) {
        entry.wordForms = wordForms
        stats.forms += 1
      }
      if (phrases.length) {
        entry.phrases = phrases
        stats.phrases += 1
      }
      if (syllables) {
        entry.syllables = syllables
        stats.syllables += 1
      }
      if (pronunciation) {
        entry.pronunciation = pronunciation
        stats.pronunciation += 1
      }
      const shard = enrichmentShardKey(word)
      const bucket = buckets.get(shard) || {}
      bucket[word] = entry
      buckets.set(shard, bucket)
      stats.entries += 1
    }

    fs.mkdirSync(OUT_DIR, { recursive: true })
    const shards = 'abcdefghijklmnopqrstuvwxyz_'.split('')
    for (const shard of shards) {
      const bucket = buckets.get(shard) || {}
      const sorted: Record<string, WordEnrichment> = {}
      for (const key of Object.keys(bucket).sort()) sorted[key] = bucket[key]
      fs.writeFileSync(path.join(OUT_DIR, `${shard}.json`), `${JSON.stringify(sorted, null, 2)}\n`)
    }
    console.log(
      `已生成词条扩展: ${stats.entries} 词（词形 ${stats.forms}、短语 ${stats.phrases}、音节 ${stats.syllables}、发音 ${stats.pronunciation}） → ${OUT_DIR}`
    )

    if (fillEnglish) {
      const spokenRows = db
        .prepare("SELECT word, spoken FROM words WHERE spoken IS NOT NULL AND spoken != ''")
        .all() as unknown as Array<Record<string, unknown>>
      const spokenByLower = new Map<string, Array<{ word: string; spoken: unknown }>>()
      for (const row of spokenRows) {
        const word = String(row.word ?? '').trim()
        if (!word) continue
        const lower = word.toLowerCase()
        const list = spokenByLower.get(lower) || []
        list.push({ word, spoken: row.spoken })
        spokenByLower.set(lower, list)
      }
      const lookupSpoken = (word: string): unknown => {
        const rows = spokenByLower.get(word.toLowerCase())
        if (!rows || !rows.length) return null
        return (rows.find(row => row.word === word) || rows[0]).spoken
      }

      const dirty = new Set<string>()
      let filled = 0
      for (const word of senseWords) {
        const entry = senses[word]
        const meaning = entry.meanings[0]?.meaning
        if (!meaning || meaning.en || !meaning.zh) continue
        const definition = firstMeaningEn(lookupSpoken(word))
        if (!definition) continue
        meaning.en = definition
        dirty.add(word)
        filled += 1
      }
      if (dirty.size) saveGlobalSenseShards(senses, dirty)
      console.log(`英文释义补全: ${filled} 词（更新 ${dirty.size} 个词条）`)
    }
  } finally {
    db.close()
  }
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
