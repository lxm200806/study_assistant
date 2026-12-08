import { getAssetBaseUrl } from '@/config/env'
import { loadJsonAsset } from '@/platform/assets'

interface AudioProfileEntry {
  id: string
  accent: 'us' | 'uk'
  gender: 'female' | 'male'
}

interface WordAudioIndex {
  version: number
  profile: string
  words: Record<string, string>
}

interface ExampleAudioIndex {
  version: number
  profile: string
  shard: string
  entries: Record<string, string>
}

let profilesPromise: Promise<AudioProfileEntry[] | null> | null = null
const wordIndexPromises: Record<string, Promise<WordAudioIndex | null>> = {}
const exampleIndexPromises: Record<string, Promise<ExampleAudioIndex | null>> = {}

function loadProfiles(): Promise<AudioProfileEntry[] | null> {
  if (profilesPromise != null) return profilesPromise
  profilesPromise = loadJsonAsset<AudioProfileEntry[]>('static/audio/profiles.json')
    .then(value => (Array.isArray(value) ? value : null))
    .catch(error => {
      console.warn('[audio-assets] profiles.json 加载失败，回退 API', error)
      return null
    })
  return profilesPromise
}

function loadWordIndex(profileId: string): Promise<WordAudioIndex | null> {
  const existing = wordIndexPromises[profileId]
  if (existing != null) return existing

  const promise = loadJsonAsset<WordAudioIndex>(
    `static/audio/${profileId}/word-index.json`
  )
    .then(value =>
      value != null && typeof value === 'object' && value.words != null ? value : null
    )
    .catch(error => {
      console.warn('[audio-assets] word-index.json 加载失败，回退 API', error)
      return null
    })
  wordIndexPromises[profileId] = promise
  return promise
}

function loadExampleIndex(
  profileId: string,
  shard: string
): Promise<ExampleAudioIndex | null> {
  const cacheKey = `${profileId}:${shard}`
  const existing = exampleIndexPromises[cacheKey]
  if (existing != null) return existing

  const promise = loadJsonAsset<ExampleAudioIndex>(
    `static/audio/${profileId}/examples-index/${shard}.json`
  )
    .then(value =>
      value != null && typeof value === 'object' && value.entries != null ? value : null
    )
    .catch(error => {
      console.warn('[audio-assets] examples-index 加载失败，回退 API', error)
      return null
    })
  exampleIndexPromises[cacheKey] = promise
  return promise
}

function normalizeWordKey(word: string): string {
  return word.trim().toLowerCase().replace(/\s+/g, ' ')
}

const MAX_EXAMPLE_LENGTH = 200

/** 与 server/src/utils/tts-text.ts 的 sanitizeForTts 保持一致（例句 key 用）。 */
function sanitizeForTts(text: string): string {
  return text
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/[‘’‚′‵`´]/g, "'")
    .replace(/[“”„″‶«»]/g, '"')
    .replace(/[←-⇿➠-➿]/gu, ' ')
    .replace(/[*_~#|\\[\]{}>]/g, ' ')
    .replace(/[—–]/g, '-')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_EXAMPLE_LENGTH)
    .trim()
}

function normalizeExampleKey(text: string): string | null {
  const sanitized = sanitizeForTts(text)
  const letters = sanitized.match(/[a-zA-Z]/g)
  if (!letters || letters.length < 2) return null
  const key = sanitized.toLowerCase().replace(/\s+/g, ' ').trim()
  return key.length > 0 ? key : null
}

const EXAMPLE_INDEX_BUCKETS = 64

/** 例句索引按 FNV-1a 哈希分桶；必须与 server/scripts/tts-assets.ts 保持一致。 */
export function exampleAudioBucket(key: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return `bucket-${String((hash >>> 0) % EXAMPLE_INDEX_BUCKETS).padStart(2, '0')}`
}

/**
 * 只有短词/短语才查本地索引；整句直接交给 API 算 hash。
 * 索引未命中时也只多一次内存查找，不影响句子播放。
 */
export function isWordAudioCandidate(text: string): boolean {
  const cleaned = text.trim()
  if (cleaned.length === 0 || cleaned.length > 40) return false
  if (/[.!?。！？]$/.test(cleaned)) return false
  return cleaned.split(/\s+/).length <= 4
}

/** 解析单词直连 NAS 的 URL；加载失败或未命中返回 null，由调用方回退 API。 */
export async function resolveWordAudioUrl(
  text: string,
  accent: 'us' | 'uk' = 'us'
): Promise<string | null> {
  if (!isWordAudioCandidate(text)) return null

  const profiles = await loadProfiles()
  if (profiles == null) return null
  const profile = profiles.find(item => item.accent === accent && item.gender === 'female')
  if (profile == null || typeof profile.id !== 'string' || profile.id.length === 0) {
    return null
  }

  const index = await loadWordIndex(profile.id)
  if (index == null || typeof index.words !== 'object') return null
  const relative = index.words[normalizeWordKey(text)] ?? index.words[text.trim()]
  if (typeof relative !== 'string' || relative.length === 0) return null

  return `${getAssetBaseUrl()}/static/audio/${profile.id}/${relative}`
}

/** 解析例句直连 NAS 的 URL；未命中返回 null，由调用方回退 API。 */
export async function resolveExampleAudioUrl(
  text: string,
  accent: 'us' | 'uk' = 'us'
): Promise<string | null> {
  const key = normalizeExampleKey(text)
  if (key == null) return null

  const profiles = await loadProfiles()
  if (profiles == null) return null
  const profile = profiles.find(item => item.accent === accent && item.gender === 'female')
  if (profile == null || typeof profile.id !== 'string' || profile.id.length === 0) {
    return null
  }

  const index = await loadExampleIndex(profile.id, exampleAudioBucket(key))
  if (index == null || typeof index.entries !== 'object') return null
  const relative = index.entries[key]
  if (typeof relative !== 'string' || relative.length === 0) return null

  return `${getAssetBaseUrl()}/static/audio/${profile.id}/${relative}`
}

/** App 启动时后台加载音色索引；失败无副作用，播放时自然回退 API。 */
export function preloadWordAudioIndex(): void {
  void (async () => {
    const profiles = await loadProfiles()
    if (profiles == null) return
    const profile = profiles.find(item => item.accent === 'us' && item.gender === 'female')
    if (profile != null) await loadWordIndex(profile.id)
  })()
}
