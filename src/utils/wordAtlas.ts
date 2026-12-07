/**
 * Word Atlas (词光) illustration lookup.
 * Source files live in assets/atlas/. H5 serves/copies them under /static/atlas;
 * mini-program and App load them from VITE_ASSET_BASE (CDN/OSS).
 * Only thumbs + word-to-id are vendored; full img/audio stay in word-atlas if needed later.
 */

import { loadJsonAsset, tryAssetUrl } from '@/platform/assets'

const ATLAS_INDEX_PATH = 'static/atlas/word-to-id.json'
const ATLAS_ROOT = 'static/atlas'

export type AtlasSize = 64 | 128 | 256 | 512

export const ATLAS_SIZES: readonly AtlasSize[] = [64, 128, 256, 512]
export const DEFAULT_ATLAS_SIZE: AtlasSize = 256

let wordToId: Record<string, string> | null = null
let loading: Promise<Record<string, string>> | null = null
let loadWarningShown = false

function stripDiacritics(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '')
}

function normalizeAtlasKey(word: string): string {
  return stripDiacritics(word || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

async function loadWordToId(): Promise<Record<string, string>> {
  if (wordToId) return wordToId
  if (loading) return loading
  loading = (async () => {
    try {
      const data = await loadJsonAsset<Record<string, string>>(ATLAS_INDEX_PATH)
      wordToId = data && typeof data === 'object' ? data : {}
    } catch (error) {
      // 非 H5 未配置 VITE_ASSET_BASE，或 CDN 不可达：词图缩略图降级为占位符
      if (!loadWarningShown) {
        loadWarningShown = true
        console.warn('[atlas] 词图索引加载失败，已降级为占位符', error)
      }
      wordToId = {}
    }
    return wordToId
  })()
  return loading
}

/** Warm the id map early (e.g. before recognition). */
export function preloadWordAtlasIndex(): void {
  void loadWordToId()
}

export function resolveAtlasIdSync(word: string, map: Record<string, string> | null = wordToId): string | null {
  const raw = (word || '').trim()
  if (!raw || !map) return null
  const lower = raw.toLowerCase()
  if (map[lower]) return map[lower]
  const key = normalizeAtlasKey(raw)
  if (key && map[key]) return map[key]
  const compact = key.replace(/-/g, '')
  if (compact && map[compact]) return map[compact]
  return null
}

export async function resolveAtlasId(word: string): Promise<string | null> {
  const map = await loadWordToId()
  return resolveAtlasIdSync(word, map)
}

function readPixelRatio(): number {
  try {
    if (typeof uni !== 'undefined' && typeof uni.getSystemInfoSync === 'function') {
      const info = uni.getSystemInfoSync()
      const ratio = Number((info as { pixelRatio?: number }).pixelRatio)
      if (ratio > 0) return ratio
    }
  } catch {
    // ignore
  }
  if (typeof window !== 'undefined' && window.devicePixelRatio > 0) {
    return window.devicePixelRatio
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
  if (!id) return null
  return tryAssetUrl(atlasImagePath(id, size))
}

export async function getAtlasThumbUrl(
  word: string,
  size: AtlasSize = DEFAULT_ATLAS_SIZE
): Promise<string | null> {
  return atlasThumbUrl(await resolveAtlasId(word), size)
}

export function getAtlasIndex(): Record<string, string> | null {
  return wordToId
}
