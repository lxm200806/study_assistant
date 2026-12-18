import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { EdgeTTS } from 'edge-tts-universal'
import { isValidTtsText, sanitizeForTts } from '../utils/tts-text'
import {
  cacheSuffix,
  voiceForAccent,
  type TtsAccent,
  type TtsGender
} from './tts-accent'
import {
  fallbackToEdgeEnabled,
  getTtsProvider,
  localCacheSuffix,
  localVoiceForAccent,
  synthesizeLocalAudio
} from './tts-local'
import {
  ASSET_EXAMPLE_MAX_CHARS,
  findPreRenderedAudio,
  profileVoiceFor
} from './audio-assets'

import { ENGLISH_ARTIFACTS } from '../data/paths'

const DEFAULT_CACHE_DIR = path.join(ENGLISH_ARTIFACTS, 'tts-cache')
const DEFAULT_MAX_CACHE_FILES = 3000
const PRUNE_EVERY_WRITES = 25

const pendingJobs = new Map<string, Promise<string>>()
let writesSincePrune = 0

function cacheDir(): string {
  const configured = process.env.TTS_CACHE_DIR?.trim()
  return configured ? path.resolve(configured) : DEFAULT_CACHE_DIR
}

function maxCacheFiles(): number {
  const value = Number(process.env.TTS_CACHE_MAX_FILES)
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : DEFAULT_MAX_CACHE_FILES
}

async function pruneCache(): Promise<void> {
  try {
    const dir = cacheDir()
    const limit = maxCacheFiles()
    const names = await fs.promises.readdir(dir)
    if (names.length <= limit) return
    const files = await Promise.all(
      names.map(async name => {
        const fullPath = path.join(dir, name)
        const stat = await fs.promises.stat(fullPath).catch(() => null)
        return stat?.isFile() ? { fullPath, mtime: stat.mtimeMs } : null
      })
    )
    const removable = files
      .filter((item): item is { fullPath: string; mtime: number } => !!item)
      .sort((a, b) => a.mtime - b.mtime)
    const removeCount = names.length - limit
    for (const item of removable.slice(0, removeCount)) {
      await fs.promises.unlink(item.fullPath).catch(() => undefined)
    }
  } catch {
    // ignore cache pruning errors
  }
}

function ensureCacheDir(): void {
  const dir = cacheDir()
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
}

function cacheFilePath(
  text: string,
  accent: TtsAccent,
  gender: TtsGender,
  suffix = cacheSuffix(accent, gender)
): string {
  const trimmed = text.trim()
  if (trimmed.length <= 64 && /^[\w\s'.-]+$/i.test(trimmed)) {
    const safe = trimmed.toLowerCase().replace(/[^a-z0-9'.-]/gi, '_')
    return path.join(cacheDir(), `${safe}${suffix}`)
  }
  const hashSource = `${gender}\n${accent}\n${trimmed.toLowerCase()}`
  const hash = crypto.createHash('sha256').update(hashSource).digest('hex').slice(0, 32)
  return path.join(cacheDir(), `h_${hash}${suffix}`)
}

function getOrStartJob(filePath: string, job: () => Promise<void>): Promise<string> {
  const existing = pendingJobs.get(filePath)
  if (existing) return existing

  const pending = job()
    .then(() => filePath)
    .finally(() => pendingJobs.delete(filePath))
  pendingJobs.set(filePath, pending)
  return pending
}

async function writeAudio(filePath: string, buffer: Buffer): Promise<void> {
  await fs.promises.writeFile(filePath, buffer)
  writesSincePrune += 1
  if (writesSincePrune >= PRUNE_EVERY_WRITES) {
    writesSincePrune = 0
    void pruneCache()
  }
}

async function fetchYoudaoAudio(text: string, accent: TtsAccent): Promise<Buffer> {
  const type = accent === 'uk' ? 1 : 2
  const url = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(text.trim())}&type=${type}`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Referer: 'https://www.youdao.com/'
      }
    })
    if (!res.ok) throw new Error('TTS_SYNTHESIS_FAILED')
    const buffer = Buffer.from(await res.arrayBuffer())
    if (buffer.length < 200) throw new Error('TTS_SYNTHESIS_FAILED')
    return buffer
  } finally {
    clearTimeout(timer)
  }
}

/**
 * HaiCi (dict.cn) exposes real 男生版/女生版 dictionary clips.
 * Youdao dictvoice only has UK/US accent — no gender — so male words use HaiCi.
 */
async function fetchHaiciAudio(
  text: string,
  accent: TtsAccent,
  gender: TtsGender
): Promise<Buffer> {
  const word = text.trim().toLowerCase()
  const pageUrl = `https://dict.cn/${encodeURIComponent(word)}`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const pageRes = await fetch(pageUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Referer: 'https://dict.cn/'
      }
    })
    if (!pageRes.ok) throw new Error('TTS_SYNTHESIS_FAILED')
    const html = await pageRes.text()

    const wantTitle = gender === 'male' ? '男生版发音' : '女生版发音'
    // Prefer accent-matched prefix: 英 fb/mb, 美 fu/mu (also fuk/muc variants)
    const preferPrefix =
      accent === 'uk'
        ? gender === 'male'
          ? ['mb', 'muc', 'mu']
          : ['fb', 'fuk', 'fu']
        : gender === 'male'
          ? ['mu', 'muc', 'mb']
          : ['fu', 'fuk', 'fb']

    const matches = [
      ...html.matchAll(/naudio="([^"]+)"[^>]*title="(男生版发音|女生版发音)"/g)
    ]
    if (!matches.length) throw new Error('TTS_SYNTHESIS_FAILED')

    const titled = matches
      .filter(m => m[2] === wantTitle)
      .map(m => m[1])
    const pool = titled.length ? titled : matches.map(m => m[1])

    let naudio = pool[0]
    for (const prefix of preferPrefix) {
      const hit = pool.find(p => p.toLowerCase().startsWith(prefix.toLowerCase()))
      if (hit) {
        naudio = hit
        break
      }
    }
    if (!naudio) throw new Error('TTS_SYNTHESIS_FAILED')

    const audioUrl = `https://audio.dict.cn/${naudio}`
    const audioRes = await fetch(audioUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Referer: 'https://dict.cn/'
      }
    })
    if (!audioRes.ok) throw new Error('TTS_SYNTHESIS_FAILED')
    const buffer = Buffer.from(await audioRes.arrayBuffer())
    if (buffer.length < 200) throw new Error('TTS_SYNTHESIS_FAILED')
    return buffer
  } finally {
    clearTimeout(timer)
  }
}

async function synthesizeEdge(text: string, voice: string): Promise<Buffer> {
  const tts = new EdgeTTS(text.trim(), voice, { rate: '-5%' })
  const result = await Promise.race([
    tts.synthesize(),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('TTS_SYNTHESIS_FAILED')), 10000)
    )
  ])
  const buffer = Buffer.from(await result.audio.arrayBuffer())
  if (buffer.length === 0) throw new Error('TTS_SYNTHESIS_FAILED')
  return buffer
}

async function synthesizeEdgeToFile(
  text: string,
  filePath: string,
  accent: TtsAccent,
  gender: TtsGender
): Promise<void> {
  try {
    let buffer: Buffer
    try {
      if (gender === 'male') {
        // Youdao has no male/female — use HaiCi 男生版 for male words
        buffer = await fetchHaiciAudio(text, accent, 'male')
      } else {
        // Female / default: Youdao (same as TypeWords)
        buffer = await fetchYoudaoAudio(text, accent)
      }
    } catch {
      try {
        if (gender === 'female') {
          buffer = await fetchHaiciAudio(text, accent, 'female')
        } else {
          buffer = await fetchYoudaoAudio(text, accent)
        }
      } catch {
        buffer = await synthesizeEdge(text, voiceForAccent(accent, gender))
      }
    }
    await writeAudio(filePath, buffer)
  } catch {
    throw new Error('TTS_SYNTHESIS_FAILED')
  }
}

async function synthesizeLocalToFile(
  text: string,
  filePath: string,
  voice: string
): Promise<void> {
  try {
    const buffer = await synthesizeLocalAudio(text, voice)
    await writeAudio(filePath, buffer)
  } catch (error) {
    if ((error as Error).message !== 'TTS_SYNTHESIS_FAILED') {
      console.error('[tts] local synthesis failed:', (error as Error).message)
    }
    throw new Error('TTS_SYNTHESIS_FAILED')
  }
}

async function removeIfPresent(filePath: string): Promise<void> {
  await fs.promises.unlink(filePath).catch(() => undefined)
}

export interface WordAudioTarget {
  /** Sanitized text that synthesis receives. */
  text: string
  /** Exact cache file for the active provider, accent, gender and voice. */
  filePath: string
}

/**
 * Resolve the cache target for a word without touching the disk. Batch tools
 * use this to scan the cache and generate only missing files; keep it in sync
 * with getWordAudioPath.
 */
export function resolveWordAudioTarget(
  word: string,
  accent: TtsAccent = 'us',
  gender: TtsGender = 'female'
): WordAudioTarget | null {
  // /api/tts accepts up to 200 chars (schema max); examples top out ~156.
  // Keeping the full sentence here avoids truncating cache/synthesis misses.
  const text = sanitizeForTts(word, ASSET_EXAMPLE_MAX_CHARS)
  if (!isValidTtsText(text, ASSET_EXAMPLE_MAX_CHARS)) return null

  if (getTtsProvider() === 'local') {
    // A profile voice is authoritative for both asset hits and synthesis.
    const voice = profileVoiceFor(accent, gender) || localVoiceForAccent(accent, gender)
    return {
      text,
      filePath: cacheFilePath(
        text,
        accent,
        gender,
        localCacheSuffix(accent, gender, voice)
      )
    }
  }

  return { text, filePath: cacheFilePath(text, accent, gender) }
}

export async function getWordAudioPath(
  word: string,
  accent: TtsAccent = 'us',
  gender: TtsGender = 'female',
  options: { force?: boolean } = {}
): Promise<string> {
  // Curated dictionary/example audio wins over the on-demand cache. force is
  // a cache-preheat/test escape hatch; batch tools regenerate assets instead.
  if (!options.force) {
    const preRendered = findPreRenderedAudio(word, accent, gender)
    if (preRendered) return preRendered
  }

  const target = resolveWordAudioTarget(word, accent, gender)
  if (!target) {
    throw new Error('INVALID_WORD')
  }
  const normalized = target.text

  const provider = getTtsProvider()
  ensureCacheDir()

  if (provider === 'local') {
    const voice = profileVoiceFor(accent, gender) || localVoiceForAccent(accent, gender)
    const localPath = target.filePath
    const localExists = fs.existsSync(localPath)
    if (localExists && !options.force) return localPath
    if (localExists) await removeIfPresent(localPath)

    const edgeFallbackPath = cacheFilePath(normalized, accent, gender)
    const canFallback = fallbackToEdgeEnabled()
    if (canFallback && fs.existsSync(edgeFallbackPath) && !options.force) {
      return edgeFallbackPath
    }

    try {
      return await getOrStartJob(localPath, () =>
        synthesizeLocalToFile(normalized, localPath, voice)
      )
    } catch {
      if (!canFallback) throw new Error('TTS_SYNTHESIS_FAILED')
      if (options.force) await removeIfPresent(edgeFallbackPath)
      return getOrStartJob(edgeFallbackPath, () =>
        synthesizeEdgeToFile(normalized, edgeFallbackPath, accent, gender)
      )
    }
  }

  const filePath = cacheFilePath(normalized, accent, gender)
  const exists = fs.existsSync(filePath)
  if (exists && !options.force) return filePath
  if (exists) await removeIfPresent(filePath)

  return getOrStartJob(filePath, () =>
    synthesizeEdgeToFile(normalized, filePath, accent, gender)
  )
}

export function getTtsVoice(): string {
  return voiceForAccent('us', 'female')
}

export function getMaxTtsLength(): number {
  return ASSET_EXAMPLE_MAX_CHARS
}
