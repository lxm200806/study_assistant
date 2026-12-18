/** 跨端存储适配：Web、小程序、App 都走 uni 同步存储。 */
export function unwrapStorage<T>(raw: unknown): T | null {
  if (raw == null || raw === '') return null
  if (typeof raw === 'object' && raw !== null && 'data' in raw) {
    const wrapped = raw as { type?: string; data?: T }
    if (wrapped.type === 'object' && wrapped.data != null) {
      return wrapped.data
    }
  }
  return raw as T
}

export function getStored<T>(key: string): T | null {
  return unwrapStorage<T>(uni.getStorageSync(key))
}

export function setStored<T>(key: string, value: T): void {
  uni.setStorageSync(key, value)
}

export function removeStored(key: string): void {
  uni.removeStorageSync(key)
}
