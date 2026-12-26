/**
 * APPX 环境配置。
 *
 * H5 生产 API 走同源 /api。图鉴/音频根地址优先：本地覆盖 → /config.json → 内置默认。
 * 发布后改服务器上的 config.json 即可，不必重打网页包。
 */
const LAN_API_BASE = 'http://192.168.31.245:3005/api'
// 微信小程序没有同源 /api 和 HBuilderX 代理，默认走线上 HTTPS 域名；
// 本地调试可在开发者工具 Storage 里设置 appxApiBase 覆盖。
const MP_API_BASE = 'https://app.muxizhiyu.cn/api'
// 内置默认（/config.json 缺失或字段为空时使用）
// 资源根：COS 上的 /zhiyu 前缀（图鉴 atlas/...、音频 audio/us-female/...）
const LAN_ASSET_BASE = 'https://zhiyuguanji-1558810284.cos.ap-beijing.myqcloud.com/zhiyu'
/**
 * 本地 H5 开发（8088 端口）资源开关：
 *   false = 直接访问 LAN_ASSET_BASE（当前 COS，需 COS 配好 CORS）
 *   true  = 走本机 5174 资源服务（读取本地 assets/）
 */
const DEV_USE_LOCAL_ASSET_SERVER = false
const API_BASE_STORAGE_KEY = 'appxApiBase'
const ASSET_BASE_STORAGE_KEY = 'appxAssetBase'
const RUNTIME_CONFIG_URL = '/config.json'

/**
 * 音频目录根（相对资源根下的 audio/，即 <assetBase>/audio/<AUDIO_ROOT>/...）。
 * 切换音频目录只改这一处（或服务器 /config.json 的 audioRoot）：
 *   us-female → audio_v2/us-female 等。
 */
export const AUDIO_ROOT = 'us-female'

/**
 * 注册是否要求手机号 + 短信验证码。
 * 腾讯云短信暂未申请通过，先关闭（注册页不显示/不校验手机号和验证码）。
 * 审核通过后改成 true，并同时在服务端环境变量设置 REGISTER_REQUIRE_SMS=true。
 */
export const REGISTER_REQUIRE_SMS = false

export const REQUEST_TIMEOUT = 30000

export interface RuntimeConfig {
  assetBase?: string
  audioRoot?: string
}

let runtimeAssetBase = ''
let runtimeAudioRoot = ''

function trimAudioRoot(value: string): string {
  return value.replace(/^\/+|\/+$/g, '')
}

export function parseRuntimeConfig(raw: unknown): RuntimeConfig {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const result: RuntimeConfig = {}
  const assetBase = (raw as { assetBase?: unknown }).assetBase
  if (typeof assetBase === 'string') {
    const normalized = trimTrailingSlash(assetBase.trim())
    if (normalized.length > 0) result.assetBase = normalized
  }
  const audioRoot = (raw as { audioRoot?: unknown }).audioRoot
  if (typeof audioRoot === 'string') {
    const normalized = trimAudioRoot(audioRoot.trim())
    if (normalized.length > 0) result.audioRoot = normalized
  }
  return result
}

export function applyRuntimeConfig(config: RuntimeConfig): void {
  runtimeAssetBase = typeof config.assetBase === 'string' ? trimTrailingSlash(config.assetBase) : ''
  runtimeAudioRoot = typeof config.audioRoot === 'string' ? trimAudioRoot(config.audioRoot) : ''
}

export function resetRuntimeConfigForTests(): void {
  runtimeAssetBase = ''
  runtimeAudioRoot = ''
}

/** 当前音频目录根，如 us-female。 */
export function getAudioRoot(): string {
  return runtimeAudioRoot.length > 0 ? runtimeAudioRoot : AUDIO_ROOT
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
  // #ifdef MP-WEIXIN
  base = MP_API_BASE
  // #endif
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
  // 本地 HBuilderX 开发端口 8088：由 DEV_USE_LOCAL_ASSET_SERVER 决定走 COS 还是本机 5174。
  if (
    DEV_USE_LOCAL_ASSET_SERVER &&
    typeof location !== 'undefined' &&
    location.port === '8088'
  ) {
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
