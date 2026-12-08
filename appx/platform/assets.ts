import { getAssetBaseUrl } from '@/config/env'

export function assetUrl(path: string): string {
  const clean = path.replace(/^\/+/, '')
  return `${getAssetBaseUrl()}/${clean}`
}

export function tryAssetUrl(path: string): string | null {
  try {
    const url = assetUrl(path)
    return url.length > 0 ? url : null
  } catch (_) {
    return null
  }
}

export async function loadJsonAsset<T>(path: string): Promise<T> {
  const url = assetUrl(path)

  if (typeof fetch === 'function') {
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null
    const timer =
      controller != null ? setTimeout(() => controller.abort(), 8000) : null
    try {
      const response = await fetch(
        url,
        controller != null ? { signal: controller.signal } : undefined
      )
      if (!response.ok) throw new Error(`资源加载失败: ${response.status}`)
      return (await response.json()) as T
    } finally {
      if (timer != null) clearTimeout(timer)
    }
  }

  if (typeof uni === 'undefined' || typeof uni.request !== 'function') {
    throw new Error('当前环境不支持加载远程资源')
  }

  return new Promise<T>((resolve, reject) => {
    uni.request({
      url,
      method: 'GET',
      timeout: 15000,
      success: (res: any) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(`资源加载失败: ${res.statusCode}`))
          return
        }
        try {
          const data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data
          resolve(data as T)
        } catch (_) {
          reject(new Error('资源 JSON 解析失败'))
        }
      },
      fail: (error: any) => reject(new Error(error?.errMsg != null ? String(error.errMsg) : '资源加载失败'))
    })
  })
}
