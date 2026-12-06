import { loadJsonAsset, tryAssetUrl } from '@/platform/assets'

const ATLAS_INDEX_PATH = 'static/atlas/word-to-id.json'
const ATLAS_THUMB_PREFIX = 'static/atlas/thumb'

let wordToId: Record<string, string> | null = null
let loading: Promise<Record<string, string>> | null = null

function normalizeAtlasKey(word: string): string {
  return word
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

async function loadWordToId(): Promise<Record<string, string>> {
  if (wordToId != null) return wordToId
  if (loading != null) return loading
  loading = (async () => {
    try {
      const data = await loadJsonAsset<Record<string, string>>(ATLAS_INDEX_PATH)
      wordToId = data != null && typeof data === 'object' ? data : {}
    } catch (error) {
      console.warn('[atlas] 词图索引加载失败，已降级为占位符', error)
      wordToId = {}
    }
    return wordToId
  })()
  return loading
}

export function preloadWordAtlasIndex(): void {
  void loadWordToId()
}

export function resolveAtlasIdSync(
  word: string,
  map: Record<string, string> | null = wordToId
): string | null {
  const raw = word.trim()
  if (raw.length === 0 || map == null) return null
  const lower = raw.toLowerCase()
  if (map[lower] != null) return map[lower]
  const key = normalizeAtlasKey(raw)
  if (key.length > 0 && map[key] != null) return map[key]
  const compact = key.replace(/-/g, '')
  if (compact.length > 0 && map[compact] != null) return map[compact]
  return null
}

export async function resolveAtlasId(word: string): Promise<string | null> {
  const map = await loadWordToId()
  return resolveAtlasIdSync(word, map)
}

export function atlasThumbUrl(id: string | null | undefined): string | null {
  if (id == null || id.length === 0) return null
  return tryAssetUrl(`${ATLAS_THUMB_PREFIX}/${id}.webp`)
}

export async function getAtlasThumbUrl(word: string): Promise<string | null> {
  return atlasThumbUrl(await resolveAtlasId(word))
}
