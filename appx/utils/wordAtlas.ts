import { loadJsonAsset, tryAssetUrl } from '@/platform/assets'
import { isMiniProgram } from '@/platform/runtime'

const ATLAS_INDEX_PATH = 'static/atlas/word-to-id.json'
const ATLAS_ROOT = 'static/atlas'

export type AtlasSize = 64 | 128 | 256 | 512

export const ATLAS_SIZES: readonly AtlasSize[] = [64, 128, 256, 512]
export const DEFAULT_ATLAS_SIZE: AtlasSize = 256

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
  map: Record<string, string> | null = wordToId,
  senseKey?: string | null
): string | null {
  const raw = word.trim()
  if (raw.length === 0 || map == null) return null
  const lower = raw.toLowerCase()
  const key = normalizeAtlasKey(raw)
  const compact = key.replace(/-/g, '')
  const sense = String(senseKey || '').trim().toLowerCase()
  // 强异义项先查 word#senseKey（如 march#month → spring），再回退拼写图。
  if (sense.length > 0) {
    for (const base of [lower, key, compact]) {
      if (base.length === 0) continue
      const hit = map[`${base}#${sense}`]
      if (hit != null) return hit
    }
  }
  if (map[lower] != null) return map[lower]
  if (key.length > 0 && map[key] != null) return map[key]
  if (compact.length > 0 && map[compact] != null) return map[compact]
  return null
}

export async function resolveAtlasId(
  word: string,
  senseKey?: string | null
): Promise<string | null> {
  const map = await loadWordToId()
  return resolveAtlasIdSync(word, map, senseKey)
}

function readPixelRatio(): number {
  try {
    if (typeof uni !== 'undefined' && typeof uni.getSystemInfoSync === 'function') {
      const info = uni.getSystemInfoSync()
      const ratio = Number((info as { pixelRatio?: number }).pixelRatio)
      if (ratio > 0) return ratio
    }
  } catch (_) {
    // ignore
  }
  return 1
}

/**
 * 按显示宽度和屏幕像素比选最近的图鉴档位。
 * 例：手机 343 CSS px、DPR 3 → 512；桌面 200 CSS px、DPR 1 → 256。
 */
export function pickAtlasSize(cssPx: number, pixelRatio?: number): AtlasSize {
  if (!Number.isFinite(cssPx) || cssPx <= 0) return DEFAULT_ATLAS_SIZE
  const ratio = pixelRatio != null && pixelRatio > 0 ? pixelRatio : readPixelRatio()
  const needed = cssPx * ratio
  for (const size of ATLAS_SIZES) {
    if (needed <= size) return size
  }
  return 512
}

export function atlasImagePath(id: string, size: AtlasSize = DEFAULT_ATLAS_SIZE): string {
  return `${ATLAS_ROOT}/${size}/${id}.webp`
}

export function atlasThumbUrl(
  id: string | null | undefined,
  size: AtlasSize = DEFAULT_ATLAS_SIZE
): string | null {
  if (id == null || id.length === 0) return null
  return tryAssetUrl(atlasImagePath(id, size))
}

const localImageCache = new Map<string, string>()

function downloadAtlas(url: string): Promise<string | null> {
  return new Promise(resolve => {
    uni.downloadFile({
      url,
      success: (res: { statusCode?: number; tempFilePath?: string }) => {
        const path = res.tempFilePath
        if (res.statusCode === 200 && path != null && path.length > 0) resolve(path)
        else resolve(null)
      },
      fail: () => resolve(null)
    })
  })
}

/** 小程序图片组件不直接显示局域网 HTTP 图，先落到本地临时文件。 */
export async function displayAtlasUrl(url: string | null): Promise<string> {
  if (url == null || url.length === 0) return ''
  if (!isMiniProgram()) return url
  const cached = localImageCache.get(url)
  if (cached != null) return cached
  const local = await downloadAtlas(url)
  if (local == null) return ''
  localImageCache.set(url, local)
  return local
}

export async function getAtlasThumbUrl(
  word: string,
  size: AtlasSize = DEFAULT_ATLAS_SIZE,
  senseKey?: string | null
): Promise<string | null> {
  return atlasThumbUrl(await resolveAtlasId(word, senseKey), size)
}
