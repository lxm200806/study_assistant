<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { AdminAuthError, api } from './api'

type Probe = { ok: boolean; state: 'ok' | 'down' | 'unconfigured' }
type Board = {
  web: Probe
  api: Probe
  database: Probe
  redis: Probe
  starting: boolean
  activeLogins: number | null
  studying: { english: number; typing: number; chinese: number } | null
}

const emit = defineEmits<{ logout: [] }>()
const data = ref<Board | null>(null)
const error = ref('')
const updated = ref('')
let timer = 0

function probeText(probe?: Probe) {
  if (!probe) return { text: '无法确认', kind: 'idle' }
  if (probe.state === 'ok') return { text: '正常', kind: 'ok' }
  if (probe.state === 'unconfigured') return { text: '未配置', kind: 'idle' }
  return { text: '异常', kind: 'down' }
}

async function browserWeb(): Promise<Probe> {
  try {
    const res = await fetch('/', { cache: 'no-store' })
    return res.ok ? { ok: true, state: 'ok' } : { ok: false, state: 'down' }
  } catch {
    return { ok: false, state: 'down' }
  }
}

async function refresh() {
  try {
    const next = await api<Board>('/api/admin/ops')
    if (next.web?.state === 'unconfigured') next.web = await browserWeb()
    data.value = next
    error.value = ''
    updated.value = `更新于 ${new Date().toLocaleTimeString()}`
  } catch (err) {
    if (err instanceof AdminAuthError) {
      emit('logout')
      return
    }
    error.value = err instanceof Error ? err.message : '刷新失败'
  }
}

onMounted(() => {
  void refresh()
  timer = window.setInterval(() => void refresh(), 15000)
})

onUnmounted(() => window.clearInterval(timer))

const web = () => probeText(data.value?.web)
const apiProbe = () => probeText(data.value?.api)
const database = () => probeText(data.value?.database)
const redis = () => probeText(data.value?.redis)
</script>

<template>
  <p class="muted">{{ updated || '尚未刷新' }}</p>
  <p class="error">{{ error }}</p>

  <section>
    <h2>在线用户</h2>
    <strong class="online">{{ data && data.activeLogins != null ? data.activeLogins : '—' }}</strong>
    <p class="muted">近 5 分钟有请求的账号</p>
  </section>

  <section>
    <h2>服务</h2>
    <div class="row">
      <span>网页</span><strong :class="web().kind">{{ web().text }}</strong>
      <span>API</span><strong :class="apiProbe().kind">{{ apiProbe().text }}</strong>
      <span>数据库</span><strong :class="database().kind">{{ database().text }}</strong>
      <span>Redis</span><strong :class="redis().kind">{{ redis().text }}</strong>
    </div>
    <p class="muted">接口{{ data ? (data.starting ? '还在启动' : '已就绪') : '无法确认' }}</p>
  </section>

  <section>
    <h2>正在练习</h2>
    <p class="muted">进入练习或交过题之后，保留 5 分钟</p>
    <div class="nums">
      <div><strong>{{ data?.studying?.english ?? '—' }}</strong><span>英语练习</span></div>
      <div><strong>{{ data?.studying?.typing ?? '—' }}</strong><span>拼写</span></div>
      <div><strong>{{ data?.studying?.chinese ?? '—' }}</strong><span>语文默写</span></div>
    </div>
  </section>

  <div class="actions">
    <button class="ghost" type="button" @click="refresh">刷新</button>
  </div>
</template>
