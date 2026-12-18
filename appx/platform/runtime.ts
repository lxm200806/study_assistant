export type RuntimePlatform = 'h5' | 'mp-weixin' | 'app' | 'unknown'

let cached: RuntimePlatform | null = null

function detectPlatform(): RuntimePlatform {
  try {
    const info = uni.getSystemInfoSync()
    const uniPlatform = String((info as { uniPlatform?: string }).uniPlatform || '')
    if (uniPlatform === 'web') return 'h5'
    if (uniPlatform === 'mp-weixin') return 'mp-weixin'
    if (uniPlatform === 'app') return 'app'
  } catch (_) {
    // ignore
  }
  return 'unknown'
}

export function getRuntimePlatform(): RuntimePlatform {
  if (cached == null) cached = detectPlatform()
  return cached
}

export function isBrowserH5(): boolean {
  return getRuntimePlatform() === 'h5'
}

export function isMiniProgram(): boolean {
  return getRuntimePlatform() === 'mp-weixin'
}

export function isApp(): boolean {
  return getRuntimePlatform() === 'app'
}
