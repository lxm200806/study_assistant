/**
 * APPX 环境配置。
 *
 * 这是迁移期的显式配置：H5 开发走同机 3005，真机 / 小程序走当前局域网。
 * 后续发布模块（M12）会把它换成构建期配置，避免把局域网地址带进生产包。
 */
const LAN_API_BASE = 'http://192.168.31.245:3005/api'
const LAN_ASSET_BASE = 'http://192.168.31.245:5174'
const API_BASE_STORAGE_KEY = 'appxApiBase'
const ASSET_BASE_STORAGE_KEY = 'appxAssetBase'

export const REQUEST_TIMEOUT = 30000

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

  let base = LAN_ASSET_BASE
  // #ifdef H5
  base = `http://${location.hostname}:5174`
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
