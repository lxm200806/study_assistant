interface Entry<V> {
  value: V
  expiresAt: number
}

/** 小型进程内 TTL 缓存（容量满时按最近最少使用淘汰）；多实例部署时仅作为本实例缓存。 */
export class TtlCache<K, V> {
  private readonly entries = new Map<K, Entry<V>>()

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 500
  ) {}

  get(key: K): V | null {
    const entry = this.entries.get(key)
    if (!entry) return null
    if (entry.expiresAt <= Date.now()) {
      this.entries.delete(key)
      return null
    }
    // 命中后移到队尾，保持 Map 顺序即最近使用顺序（过期时间不变）。
    this.entries.delete(key)
    this.entries.set(key, entry)
    return entry.value
  }

  set(key: K, value: V): void {
    const now = Date.now()
    // Expired entries should not consume the capacity budget. This matters for
    // low-traffic processes where no get() happens between writes.
    for (const [entryKey, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(entryKey)
    }
    this.entries.delete(key)
    if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value
      if (oldest !== undefined) this.entries.delete(oldest)
    }
    this.entries.set(key, { value, expiresAt: now + this.ttlMs })
  }

  delete(key: K): void {
    this.entries.delete(key)
  }

  clear(): void {
    this.entries.clear()
  }
}
