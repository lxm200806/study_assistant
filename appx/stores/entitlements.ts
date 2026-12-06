import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { entitlementsAPI } from '@/services/entitlements'
import type { EntitlementsSnapshot } from '@/services/entitlements'

export const useEntitlementsStore = defineStore('entitlements', () => {
  const snapshot = ref<EntitlementsSnapshot | null>(null)
  const loading = ref(false)
  let inflight: Promise<void> | null = null

  const permissions = computed(() => {
    return snapshot.value != null ? snapshot.value.permissions : {}
  })
  const subscriptions = computed(() => (snapshot.value != null ? snapshot.value.subscriptions : []))
  const credits = computed(() => (snapshot.value != null ? snapshot.value.credits.balance : 0))
  const isAdmin = computed(() => (snapshot.value != null ? snapshot.value.isAdmin : false))

  function has(key: string): boolean {
    if (isAdmin.value) return true
    const entry = permissions.value[key]
    return entry != null && entry.active === true
  }

  function remaining(key: string): number | null {
    const entry = permissions.value[key]
    return entry != null ? entry.remaining : null
  }

  function reset(): void {
    snapshot.value = null
    inflight = null
    loading.value = false
  }

  async function load(force = false): Promise<void> {
    if (!force && snapshot.value != null) return
    if (inflight != null) return inflight
    loading.value = true
    inflight = entitlementsAPI
      .get()
      .then(result => {
        if (result.data != null) snapshot.value = result.data
      })
      .catch(() => {
        // 权限接口失败不阻塞页面，保留上一份快照
      })
      .finally(() => {
        loading.value = false
        inflight = null
      })
    return inflight
  }

  function apply(data: EntitlementsSnapshot): void {
    snapshot.value = data
  }

  return {
    snapshot,
    loading,
    permissions,
    subscriptions,
    credits,
    isAdmin,
    has,
    remaining,
    load,
    apply,
    reset
  }
})
