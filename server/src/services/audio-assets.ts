import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import profilesJson from '../data/audio-profiles.json'
import { MAX_TTS_LENGTH, isValidTtsText, sanitizeForTts } from '../utils/tts-text'
import type { TtsAccent, TtsGender } from './tts-accent'

/**
 * The /api/tts query schema allows up to 200 chars, and dictionary example
 * sentences top out at ~156. Assets therefore key examples on the sanitized
 * text up to 200 chars, while words keep the historical 120-char limit.
 */
export const ASSET_EXAMPLE_MAX_CHARS = 200

/**
 * Kokoro 合成孤立小写词时偶尔会截断/读错：G2P 不给重音时，时长预测会把
 * 单词读成很短的一段（they）；缩写也会按普通单词读（mm → “嗯”）。
 * 这里只替换送去合成的文本，资产路径和查找 key 仍按原单词生成。
 */
const WORD_SYNTHESIS_OVERRIDES: Record<string, string> = {
  they: 'They',
  mm: 'M.M.'
}

export function wordSynthesisOverride(word: string): string | undefined {
  return WORD_SYNTHESIS_OVERRIDES[word.trim().toLowerCase()]
}

export interface AudioProfile {
  id: string
  label: string
  backend: string
  accent: TtsAccent
  gender: TtsGender
  voice: string
}

export interface PreparedAssetText {
  /** Sanitized text sent to synthesis (case/punctuation preserved). */
  display: string
  /** Lowercased, whitespace-collapsed lookup key used for paths. */
  key: string
}

const PROFILE_ID_PATTERN = /^[a-z0-9._-]+$/i

function readProfiles(): AudioProfile[] {
  const raw = profilesJson as Array<Record<string, unknown>>
  const seen = new Set<string>()
  const profiles: AudioProfile[] = []
  for (const item of raw) {
    const id = String(item.id ?? '').trim()
    const voice = String(item.voice ?? '').trim()
    if (!id || !voice || !PROFILE_ID_PATTERN.test(id)) {
      throw new Error(`AUDIO_PROFILE_INVALID：${id || '(missing id)'}`)
    }
    if (seen.has(id)) throw new Error(`AUDIO_PROFILE_DUPLICATE：${id}`)
    seen.add(id)
    profiles.push({
      id,
      label: String(item.label ?? id),
      backend: String(item.backend ?? 'kokoro'),
      accent: item.accent === 'uk' ? 'uk' : 'us',
      gender: item.gender === 'male' ? 'male' : 'female',
      voice
    })
  }
  return profiles
}

const profiles = readProfiles()

export function listAudioProfiles(): AudioProfile[] {
  return profiles.slice()
}

export function getAudioProfile(id: string): AudioProfile | undefined {
  return profiles.find(profile => profile.id === id)
}

export function defaultAudioProfile(): AudioProfile {
  const first = profiles[0]
  if (!first) throw new Error('AUDIO_PROFILE_MISSING')
  return first
}

/** First profile configured for an accent/gender wins; none → no asset hit. */
export function profileForAccentGender(
  accent: TtsAccent,
  gender: TtsGender
): AudioProfile | undefined {
  return profiles.find(profile => profile.accent === accent && profile.gender === gender)
}

/**
 * The voice a request should use for this accent/gender. A configured profile
 * is authoritative so asset hits and on-demand synthesis always match.
 */
export function profileVoiceFor(
  accent: TtsAccent,
  gender: TtsGender
): string | undefined {
  return profileForAccentGender(accent, gender)?.voice
}

/** `TTS_ASSET_LIBRARY=off|false|0` disables reading pre-rendered assets. */
export function audioAssetsEnabled(): boolean {
  const value = process.env.TTS_ASSET_LIBRARY?.trim().toLowerCase()
  return value !== 'off' && value !== 'false' && value !== '0'
}

function defaultAudioAssetRoot(): string {
  // 本地/仓库：assets/audio（和 assets/atlas 同级）；
  // 旧目录与生产容器卷仍兼容：server/data/audio、/app/data/audio。
  const candidates = [
    path.join(__dirname, '../../../assets/audio'),
    path.join(__dirname, '../../data/audio')
  ]
  return candidates.find(candidate => fs.existsSync(candidate)) ?? candidates[0]
}

export function audioAssetRoot(): string {
  const configured = process.env.TTS_ASSET_DIR?.trim()
  return configured ? path.resolve(configured) : defaultAudioAssetRoot()
}

export function audioProfileDir(profile: AudioProfile): string {
  return path.join(audioAssetRoot(), profile.id)
}

/**
 * 音频目录根（相对 /static/audio）。
 * 换目录只改这里或环境变量 TTS_AUDIO_SUBDIR：
 *   us-female → audio_v2/us-female 等。
 */
const DEFAULT_AUDIO_SUBDIR = 'us-female'

function audioSubdir(): string {
  const configured = process.env.TTS_AUDIO_SUBDIR?.trim()
  const clean = configured ? configured.replace(/^\/+|\/+$/g, '') : ''
  return clean.length > 0 ? clean : DEFAULT_AUDIO_SUBDIR
}

function defaultAudioV1Root(): string {
  const subdir = audioSubdir()
  const candidates = [
    path.join(__dirname, '../../../assets/audio', subdir),
    path.join(__dirname, '../../../assets', subdir),
    path.join(__dirname, '../../data/audio', subdir),
    path.join(__dirname, '../../data', subdir),
    path.join(audioAssetRoot(), subdir)
  ]
  return candidates.find(candidate => fs.existsSync(candidate)) ?? candidates[0]
}

export function audioV1Root(): string {
  const configured = process.env.TTS_ASSET_V1_DIR?.trim()
  return configured ? path.resolve(configured) : defaultAudioV1Root()
}

/** 新目录的单词文件名就是规范化后的短语（如 word/a box of.mp3）。 */
function buildV1WordRelativePath(key: string): string {
  const canonical = key.trim().toLowerCase().replace(/\s+/g, ' ')
  return `word/${canonical}.mp3`
}

function hasNonAsciiLetter(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code > 0x7f && /\p{L}/u.test(char)) return true
  }
  return false
}

/**
 * Canonicalize a word or example sentence the same way in the generator and
 * the request path. Returns null when the text cannot be pronounced sensibly
 * (fewer than 2 letters, or non-ASCII letters that sanitization would drop).
 */
export function prepareAssetText(
  text: string,
  kind: 'word' | 'example'
): PreparedAssetText | null {
  if (!text || hasNonAsciiLetter(text)) return null
  const maxLen = kind === 'example' ? ASSET_EXAMPLE_MAX_CHARS : MAX_TTS_LENGTH
  const display = sanitizeForTts(text, maxLen)
  if (!isValidTtsText(display, maxLen)) return null
  const key = display.toLowerCase().replace(/\s+/g, ' ').trim()
  return key ? { display, key } : null
}

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex')
}

/**
 * words/<first-letter>/<slug>.mp3
 * Slugs stay readable; a short content hash is appended only when the readable
 * form is lossy (e.g. "cheque/check" -> cheque_check--<hash8>).
 */
export function buildWordAssetRelativePath(key: string): string {
  const canonical = key.trim().toLowerCase().replace(/\s+/g, ' ')
  const normalized = canonical.replace(/\s+/g, '_')
  let slug = normalized
    .replace(/[^a-z0-9'.-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
  if (!slug || slug.length > 100) {
    slug = `h_${sha256(canonical).slice(0, 16)}`
  } else if (slug !== normalized) {
    slug = `${slug}--${sha256(canonical).slice(0, 8)}`
  }
  const shard = /^[a-z]/.test(canonical) ? canonical[0] : '_'
  return `words/${shard}/${slug}.mp3`
}

/**
 * examples/<hash-prefix>/<hash>.mp3
 * Example text is too long and too collision-prone for readable filenames;
 * the request side derives the same hash from the text.
 */
export function buildExampleAssetRelativePath(key: string): string {
  const canonical = key.trim().toLowerCase().replace(/\s+/g, ' ')
  const digest = sha256(canonical).slice(0, 32)
  return `examples/${digest.slice(0, 2)}/${digest}.mp3`
}

function existsNonEmpty(filePath: string): boolean {
  try {
    return fs.statSync(filePath).size > 0
  } catch {
    return false
  }
}

interface AssetManifestIndex {
  mtimeMs: number
  files: Set<string>
}

const v1ManifestIndexes = new Map<string, AssetManifestIndex>()

/**
 * audio/us-female 目录下 manifest.json 的 files 列表（word/split）与 examples-index 作为可用性索引；
 * 在 API 不持有音频文件时也能判断是否该把请求重定向到 NAS/CDN。
 */
function loadV1ManifestIndex(root: string): Set<string> | null {
  const manifestPath = path.join(root, 'manifest.json')
  let stat: fs.Stats
  try {
    stat = fs.statSync(manifestPath)
  } catch {
    return null
  }

  const cached = v1ManifestIndexes.get(root)
  if (cached && cached.mtimeMs === stat.mtimeMs) return cached.files

  try {
    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      files?: Array<{ file?: string }>
      words?: Record<string, { file?: string }>
      examples?: Record<string, { file?: string }>
    }
    const files = new Set<string>()
    for (const item of raw.files || []) {
      if (item?.file) files.add(item.file)
    }
    for (const item of Object.values(raw.words || {})) {
      if (item?.file) files.add(item.file)
    }
    for (const item of Object.values(raw.examples || {})) {
      if (item?.file) files.add(item.file)
    }
    const indexDir = path.join(root, 'examples-index')
    if (fs.existsSync(indexDir)) {
      for (const name of fs.readdirSync(indexDir)) {
        if (!name.endsWith('.json')) continue
        try {
          const shard = JSON.parse(
            fs.readFileSync(path.join(indexDir, name), 'utf8')
          ) as { entries?: Record<string, unknown> }
          for (const value of Object.values(shard.entries || {})) {
            if (typeof value === 'string' && value.length > 0) files.add(value)
          }
        } catch {
          // 忽略损坏的分桶索引
        }
      }
    }
    v1ManifestIndexes.set(root, { mtimeMs: stat.mtimeMs, files })
    return files
  } catch {
    return cached?.files ?? null
  }
}

function encodeRelativePath(relative: string): string {
  return relative
    .split('/')
    .map(part => encodeURIComponent(part))
    .join('/')
}

function joinV1AssetUrl(base: string, relative: string): string {
  return `${base.replace(/\/+$/, '')}/${encodeRelativePath(audioSubdir())}/${encodeRelativePath(relative)}`
}

/**
 * 配置 TTS_ASSET_BASE_URL 后，命中的预渲染音频不再由 API 传输，
 * 而是返回外部静态地址（极空间 / CDN）。manifest 作为可用性索引；
 * 若 API 本地有文件但 manifest 过期，也会回退到文件存在性检查。
 */
export function getExternalAudioUrl(
  text: string,
  accent: TtsAccent,
  gender: TtsGender
): string | null {
  const base = process.env.TTS_ASSET_BASE_URL?.trim()
  if (!base || !audioAssetsEnabled()) return null

  const profile = profileForAccentGender(accent, gender)
  if (!profile) return null

  const root = audioV1Root()
  const files = loadV1ManifestIndex(root)
  const exists = (relative: string) =>
    files?.has(relative) || existsNonEmpty(path.join(root, relative))

  const word = prepareAssetText(text, 'word')
  if (word) {
    const relative = buildV1WordRelativePath(word.key)
    if (exists(relative)) return joinV1AssetUrl(base, relative)
  }

  const example = prepareAssetText(text, 'example')
  if (example) {
    const relative = buildExampleAssetRelativePath(example.key)
    if (exists(relative)) return joinV1AssetUrl(base, relative)
  }

  return null
}

/**
 * Return a pre-rendered asset for the requested text, if one exists. Word
 * paths are checked first (readable), then example hashes. Missing profile or
 * disabled library falls through to the existing cache/synthesis flow.
 */
export function findPreRenderedAudio(
  text: string,
  accent: TtsAccent,
  gender: TtsGender
): string | null {
  if (!audioAssetsEnabled()) return null
  const profile = profileForAccentGender(accent, gender)
  if (!profile) return null
  const dir = audioV1Root()

  const word = prepareAssetText(text, 'word')
  if (word) {
    const filePath = path.join(dir, buildV1WordRelativePath(word.key))
    if (existsNonEmpty(filePath)) return filePath
  }

  const example = prepareAssetText(text, 'example')
  if (example) {
    const filePath = path.join(dir, buildExampleAssetRelativePath(example.key))
    if (existsNonEmpty(filePath)) return filePath
  }

  return null
}
