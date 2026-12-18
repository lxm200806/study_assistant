/**
 * APPX 环境配置。
 *
 * H5 生产 API 走同源 /api。图鉴/音频根地址优先：本地覆盖 → /config.json → 内置默认。
 * 发布后改服务器上的 config.json 即可，不必重打网页包。
 */
const LAN_API_BASE = 'http://192.168.31.245:3005/api'
// 内置默认（/config.json 缺失或字段为空时使用）
const LAN_ASSET_BASE = 'http://192.168.31.184:18090'
const API_BASE_STORAGE_KEY = 'appxApiBase'
const ASSET_BASE_STORAGE_KEY = 'appxAssetBase'
const RUNTIME_CONFIG_URL = '/config.json'

export const REQUEST_TIMEOUT = 30000

export interface RuntimeConfig {
  assetBase?: string
}

let runtimeAssetBase = ''

export function parseRuntimeConfig(raw: unknown): RuntimeConfig {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const assetBase = (raw as { assetBase?: unknown }).assetBase
  if (typeof assetBase !== 'string') return {}
  const normalized = trimTrailingSlash(assetBase.trim())
  return normalized.length > 0 ? { assetBase: normalized } : {}
}

export function applyRuntimeConfig(config: RuntimeConfig): void {
  runtimeAssetBase = typeof config.assetBase === 'string' ? trimTrailingSlash(config.assetBase) : ''
}

export function resetRuntimeConfigForTests(): void {
  runtimeAssetBase = ''
}

/** 拉取同源 /config.json；失败时保持内置默认，不抛错。 */
export function loadRuntimeConfig(): Promise<void> {
  return new Promise(resolve => {
    try {
      uni.request({
        url: RUNTIME_CONFIG_URL,
        method: 'GET',
        timeout: 5000,
        success: res => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            applyRuntimeConfig(parseRuntimeConfig(res.data))
          }
          resolve()
        },
        fail: () => resolve()
      })
    } catch (_) {
      resolve()
    }
  })
}

export function getApiBaseUrl(): string {
  const stored = uni.getStorageSync(API_BASE_STORAGE_KEY)
  if (typeof stored === 'string' && stored.length > 0) {
    return trimTrailingSlash(stored)
  }

  let base = LAN_API_BASE
  // #ifdef H5
  // H5 走同源 /api（HBuilderX devServer 代理，生产由 Nginx 代理），
  // 避免音频元素被跨源 CORP 策略拦截。
  base = `${location.origin}/api`
  // #endif
  return trimTrailingSlash(base)
}

export function setApiBaseUrl(value: string): void {
  const normalized = trimTrailingSlash(value)
  if (normalized.length > 0) {
    uni.setStorageSync(API_BASE_STORAGE_KEY, normalized)
  } else {
    uni.removeStorageSync(API_BASE_STORAGE_KEY)
  }
}

export function getAssetBaseUrl(): string {
  const stored = uni.getStorageSync(ASSET_BASE_STORAGE_KEY)
  if (typeof stored === 'string' && stored.length > 0) {
    return trimTrailingSlash(stored)
  }
  if (runtimeAssetBase.length > 0) {
    return runtimeAssetBase
  }
  let base = LAN_ASSET_BASE
  // #ifdef H5
  // 本地 HBuilderX 开发端口 5273 使用本机资源服务 5174（appx-assets），不依赖 NAS。
  if (typeof location !== 'undefined' && location.port === '5273') {
    base = `${location.protocol}//${location.hostname}:5174`
  }
  // #endif
  return trimTrailingSlash(base)
}

export function setAssetBaseUrl(value: string): void {
  const normalized = trimTrailingSlash(value)
  if (normalized.length > 0) {
    uni.setStorageSync(ASSET_BASE_STORAGE_KEY, normalized)
  } else {
    uni.removeStorageSync(ASSET_BASE_STORAGE_KEY)
  }
}

function trimTrailingSlash(value: string): string {
  let result = value
  while (result.endsWith('/')) result = result.slice(0, -1)
  return result
}
