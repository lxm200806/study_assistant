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

let profilesPromise: Promise<AudioProfileEntry[] | null> | null = null
const wordIndexPromises: Record<string, Promise<WordAudioIndex | null>> = {}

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

function normalizeWordKey(word: string): string {
  return word.trim().toLowerCase().replace(/\s+/g, ' ')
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

/** App 启动时后台加载音色索引；失败无副作用，播放时自然回退 API。 */
export function preloadWordAudioIndex(): void {
  void (async () => {
    const profiles = await loadProfiles()
    if (profiles == null) return
    const profile = profiles.find(item => item.accent === 'us' && item.gender === 'female')
    if (profile != null) await loadWordIndex(profile.id)
  })()
}
