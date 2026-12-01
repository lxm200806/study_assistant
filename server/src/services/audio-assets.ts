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

export function audioAssetRoot(): string {
  const configured = process.env.TTS_ASSET_DIR?.trim()
  return configured ? path.resolve(configured) : path.join(__dirname, '../../data/audio')
}

export function audioProfileDir(profile: AudioProfile): string {
  return path.join(audioAssetRoot(), profile.id)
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
  const dir = audioProfileDir(profile)

  const word = prepareAssetText(text, 'word')
  if (word) {
    const filePath = path.join(dir, buildWordAssetRelativePath(word.key))
    if (existsNonEmpty(filePath)) return filePath
  }

  const example = prepareAssetText(text, 'example')
  if (example) {
    const filePath = path.join(dir, buildExampleAssetRelativePath(example.key))
    if (existsNonEmpty(filePath)) return filePath
  }

  return null
}
