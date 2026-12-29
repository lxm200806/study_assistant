<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { AdminAuthError, api } from './api'
import { canManageOperations, normalizeRole, type AdminRole } from './roles'

type BotPlan = { minMinutes: number; maxMinutes: number; capMinutes: number; longRatio: number }
type BotControl = {
  paused: boolean
  concurrency: number | null
  plan: BotPlan | null
  pausedAccounts: string[]
}
type BotAccountState = 'done' | 'running' | 'waiting' | 'paused'
type BotAccount = {
  u: string
  group: string
  memory: number
  book: string
  status: BotAccountState
  spentMin: number
  targetMin: number
  startMin: number
}
type BotConfig = {
  concurrency: number
  pollMs: number
  minMinutes: number
  maxMinutes: number
  capMinutes: number
  longRatio: number
  startHour: number
  endHour: number
}
type BotStatus = {
  at: string
  dateKey: string
  tz: string
  paused: boolean
  concurrency: number
  total: number
  running: number
  done: number
  pending: number
  memory: { '9': number; '8': number; '6': number }
  config: BotConfig
  accounts: BotAccount[]
}
type BotResponse = {
  control: BotControl
  status: BotStatus | null
  online: boolean
  staleDate: boolean
  serverTime: string
}

const props = defineProps<{ role?: AdminRole }>()
const emit = defineEmits<{ logout: [] }>()
const canEdit = computed(() => canManageOperations(normalizeRole(props.role)))

const GROUP_LABELS: Record<string, string> = {
  pep: '人教版',
  jt: '人教精通版',
  powerup_od: 'Power Up → OD',
  cambridge: '剑桥 KET/PET',
  kew: '高频词 KEW',
  xsw: '外研新思维'
}

const data = ref<BotResponse | null>(null)
const error = ref('')
const notice = ref('')
const updated = ref('')
const busy = ref(false)
const refreshing = ref(false)
let timer = 0
let formInitialized = false

// 表单只在首次加载和保存成功后从 control 同步，轮询不覆盖正在编辑的输入框
const concurrencyInput = ref<string>('')
const planMin = ref<number | null>(null)
const planMax = ref<number | null>(null)
const planCap = ref<number | null>(null)
const planRatio = ref<number | null>(null)

const search = ref('')
const stateFilter = ref<'all' | BotAccountState>('all')

const status = computed(() => data.value?.status ?? null)
const control = computed(() => data.value?.control ?? null)
const online = computed(() => data.value?.online === true)
const pausedAccounts = computed(() => control.value?.pausedAccounts ?? [])

const filteredAccounts = computed(() => {
  const list = status.value?.accounts ?? []
  const q = search.value.trim().toLowerCase()
  return list.filter(acc => {
    if (stateFilter.value !== 'all' && acc.status !== stateFilter.value) return false
    if (q.length > 0 && !acc.u.toLowerCase().includes(q) && !acc.book.toLowerCase().includes(q)) {
      return false
    }
    return true
  })
})

function syncForm(): void {
  const c = data.value?.control
  if (!c) return
  concurrencyInput.value = c.concurrency != null ? String(c.concurrency) : ''
  if (c.plan) {
    planMin.value = c.plan.minMinutes
    planMax.value = c.plan.maxMinutes
    planCap.value = c.plan.capMinutes
    planRatio.value = c.plan.longRatio
  } else {
    const cfg = data.value?.status?.config
    planMin.value = cfg?.minMinutes ?? 30
    planMax.value = cfg?.maxMinutes ?? 60
    planCap.value = cfg?.capMinutes ?? 120
    planRatio.value = cfg?.longRatio ?? 0.2
  }
}

async function refresh(): Promise<void> {
  if (refreshing.value) return
  refreshing.value = true
  try {
    const next = await api<BotResponse>('/api/admin/bot')
    data.value = next
    error.value = ''
    updated.value = `更新于 ${new Date().toLocaleTimeString()}`
    if (!formInitialized) {
      formInitialized = true
      syncForm()
    }
  } catch (err) {
    if (err instanceof AdminAuthError) {
      emit('logout')
      return
    }
    error.value = err instanceof Error ? err.message : '刷新失败'
  } finally {
    refreshing.value = false
  }
}

async function sendControl(patch: Partial<BotControl>, okText: string): Promise<boolean> {
  if (!canEdit.value || busy.value) return false
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    const next = await api<BotControl>('/api/admin/bot/control', {
      method: 'PUT',
      body: JSON.stringify(patch)
    })
    if (data.value) data.value = { ...data.value, control: next }
    notice.value = okText
    return true
  } catch (err) {
    if (err instanceof AdminAuthError) {
      emit('logout')
      return false
    }
    error.value = err instanceof Error ? err.message : '保存失败'
    return false
  } finally {
    busy.value = false
  }
}

async function togglePause(): Promise<void> {
  if (!control.value) return
  const nextPaused = !control.value.paused
  await sendControl(
    { paused: nextPaused },
    nextPaused ? '已暂停全部账号：不再开始新学习，正在学的学完当前一轮后停下' : '已恢复全部账号学习'
  )
}

async function saveConcurrency(): Promise<void> {
  const raw = concurrencyInput.value.trim()
  let value: number | null = null
  if (raw.length > 0) {
    const parsed = Number(raw)
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 200) {
      error.value = '并发数需为 1–200 的整数，留空表示使用机器人默认值'
      return
    }
    value = parsed
  }
  const ok = await sendControl(
    { concurrency: value },
    value == null ? '并发已恢复默认' : `并发已设为 ${value}`
  )
  if (ok) syncForm()
}

async function resetConcurrency(): Promise<void> {
  const ok = await sendControl({ concurrency: null }, '并发已恢复默认')
  if (ok) syncForm()
}

async function savePlan(): Promise<void> {
  const min = Number(planMin.value)
  const max = Number(planMax.value)
  const cap = Number(planCap.value)
  const ratio = Number(planRatio.value)
  if (
    !Number.isInteger(min) ||
    !Number.isInteger(max) ||
    !Number.isInteger(cap) ||
    min < 1 ||
    max < min ||
    cap < max ||
    cap > 1440
  ) {
    error.value = '时长需为整数分钟，且 最短 ≤ 最长 ≤ 封顶（封顶最多 1440 分钟）'
    return
  }
  if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) {
    error.value = '加练比例需在 0–1 之间（如 0.2 表示 20%）'
    return
  }
  const ok = await sendControl(
    { plan: { minMinutes: min, maxMinutes: max, capMinutes: cap, longRatio: ratio } },
    '每日时长计划已保存（尚未生成今日计划的账号立即生效，其余次日生效）'
  )
  if (ok) syncForm()
}

async function resetPlan(): Promise<void> {
  const ok = await sendControl({ plan: null }, '已恢复默认时长（沿用机器人本地配置）')
  if (ok) syncForm()
}

async function toggleAccount(username: string): Promise<void> {
  const current = pausedAccounts.value
  const wasPaused = current.includes(username)
  const next = wasPaused ? current.filter(u => u !== username) : [...current, username]
  await sendControl({ pausedAccounts: next }, wasPaused ? `已恢复 ${username}` : `已暂停 ${username}`)
}

function stateLabel(state: BotAccountState): string {
  if (state === 'done') return '已完成'
  if (state === 'running') return '学习中'
  if (state === 'paused') return '已暂停'
  return '等待'
}

function stateClass(state: BotAccountState): string {
  if (state === 'done') return 'tag ok'
  if (state === 'paused') return 'tag warn'
  return 'tag'
}

function formatStart(startMin: number): string {
  const hour = Math.floor(startMin / 60)
  const minute = startMin % 60
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

onMounted(() => {
  void refresh()
  timer = window.setInterval(() => void refresh(), 10000)
})

onUnmounted(() => window.clearInterval(timer))
</script>

<template>
  <p class="muted">{{ updated || '尚未刷新' }}</p>
  <p class="error">{{ error }}</p>
  <p v-if="notice" class="notice">{{ notice }}</p>

  <section>
    <div class="section-head">
      <div>
        <h2>学习机器人</h2>
        <p class="muted">
          状态：
          <strong :class="online ? 'ok' : 'down'">{{ online ? '在线' : '离线' }}</strong>
          · 最近心跳 {{ status ? new Date(status.at).toLocaleString() : '无' }}
          <template v-if="status"> · 今日 {{ status.dateKey }}（{{ status.tz }}）</template>
        </p>
      </div>
      <div class="actions">
        <button class="ghost" type="button" @click="refresh">刷新</button>
      </div>
    </div>
    <p v-if="data && !online" class="muted small">
      机器人当前离线（未部署、已停止或心跳超时），下方为最后一次上报的快照；控制项仍可保存，机器人上线后生效。
    </p>
    <p v-if="data?.staleDate" class="muted small">
      最近一次心跳不是今天的（机器人今天还没启动或已停止）。
    </p>

    <div class="kpi-grid kpi-grid-5">
      <div class="kpi-card">
        <span>账号总数</span><strong>{{ status?.total ?? '—' }}</strong>
      </div>
      <div class="kpi-card ok">
        <span>今日完成</span><strong>{{ status?.done ?? '—' }}</strong>
      </div>
      <div class="kpi-card accent">
        <span>学习中</span><strong>{{ status?.running ?? '—' }}</strong>
      </div>
      <div class="kpi-card">
        <span>待开始</span><strong>{{ status?.pending ?? '—' }}</strong>
      </div>
      <div class="kpi-card" :class="control?.paused ? 'warn' : ''">
        <span>生效并发</span><strong>{{ status?.concurrency ?? '—' }}</strong>
        <small>全局{{ control?.paused ? '已暂停' : '运行中' }} · 单号暂停 {{ pausedAccounts.length }} 个</small>
      </div>
    </div>

    <h3>记忆力分布</h3>
    <div class="nums">
      <div><strong>{{ status?.memory?.['9'] ?? '—' }}</strong><span>9 分 聪明</span></div>
      <div><strong>{{ status?.memory?.['8'] ?? '—' }}</strong><span>8 分 普通</span></div>
      <div><strong>{{ status?.memory?.['6'] ?? '—' }}</strong><span>6 分 偏弱</span></div>
    </div>
  </section>

  <section>
    <h2>控制</h2>
    <div class="actions">
      <button
        type="button"
        :class="control?.paused ? '' : 'danger'"
        :disabled="!canEdit || busy || !control"
        @click="togglePause"
      >{{ control?.paused ? '恢复全部账号学习' : '暂停全部账号' }}</button>
      <span v-if="control?.paused" class="muted small">
        已暂停：不再开始新学习，正在学的学完当前一轮后停下，已学时长保留，恢复后继续
      </span>
    </div>

    <h3>并发数</h3>
    <div class="split-2">
      <label>同时在学的账号数（1–200，留空 = 机器人本地配置）
        <input
          v-model="concurrencyInput"
          type="number"
          min="1"
          max="200"
          step="1"
          :placeholder="status ? String(status.config.concurrency) : '16'"
          :disabled="!canEdit"
        />
      </label>
    </div>
    <div class="actions">
      <button type="button" :disabled="!canEdit || busy" @click="saveConcurrency">保存并发</button>
      <button type="button" class="ghost" :disabled="!canEdit || busy" @click="resetConcurrency">恢复默认</button>
    </div>

    <h3>每日时长计划</h3>
    <p class="muted small">
      普通账号每天在「最短–最长」分钟之间学；「加练比例」的账号学「最长–封顶」分钟。
      对今天尚未生成学习计划的账号立即生效，其余次日生效（机器人下一次心跳后显示新的生效值）。
    </p>
    <div class="split-2">
      <label>最短（分钟）
        <input v-model.number="planMin" type="number" min="1" max="1440" step="1" :disabled="!canEdit" />
      </label>
      <label>最长（分钟）
        <input v-model.number="planMax" type="number" min="1" max="1440" step="1" :disabled="!canEdit" />
      </label>
      <label>封顶（分钟）
        <input v-model.number="planCap" type="number" min="1" max="1440" step="1" :disabled="!canEdit" />
      </label>
      <label>加练比例（0–1，如 0.2）
        <input v-model.number="planRatio" type="number" min="0" max="1" step="0.05" :disabled="!canEdit" />
      </label>
    </div>
    <div class="actions">
      <button type="button" :disabled="!canEdit || busy" @click="savePlan">保存时长计划</button>
      <button type="button" class="ghost" :disabled="!canEdit || busy" @click="resetPlan">恢复默认</button>
    </div>
    <p v-if="!canEdit" class="muted">当前角色只读，控制操作需要超级管理员或运营角色。</p>
  </section>

  <section>
    <h2>账号明细（{{ filteredAccounts.length }} / {{ status?.accounts?.length ?? 0 }}）</h2>
    <div class="filters">
      <label>搜索（用户名 / 词书）
        <input v-model="search" placeholder="如 bot001 / pep-g1a-2024" />
      </label>
      <label>今日状态
        <select v-model="stateFilter">
          <option value="all">全部</option>
          <option value="running">学习中</option>
          <option value="done">已完成</option>
          <option value="waiting">等待</option>
          <option value="paused">已暂停</option>
        </select>
      </label>
    </div>
    <div class="table-wrap">
      <table class="data-table compact">
        <thead>
          <tr>
            <th>账号</th>
            <th>分组</th>
            <th>记忆力</th>
            <th>当前词书</th>
            <th>今日状态</th>
            <th>已学 / 目标</th>
            <th>计划开始</th>
            <th>单号控制</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="acc in filteredAccounts" :key="acc.u">
            <td>{{ acc.u }}</td>
            <td>{{ GROUP_LABELS[acc.group] || acc.group }}</td>
            <td>{{ acc.memory }} 分</td>
            <td>{{ acc.book }}</td>
            <td><span :class="stateClass(acc.status)">{{ stateLabel(acc.status) }}</span></td>
            <td>{{ acc.spentMin }} / {{ acc.targetMin }} 分</td>
            <td>{{ formatStart(acc.startMin) }}</td>
            <td>
              <button
                type="button"
                class="ghost"
                :disabled="!canEdit || busy || Boolean(control?.paused)"
                @click="toggleAccount(acc.u)"
              >{{ pausedAccounts.includes(acc.u) ? '恢复该号' : '暂停该号' }}</button>
            </td>
          </tr>
          <tr v-if="(status?.accounts?.length ?? 0) === 0">
            <td colspan="8" class="muted">暂无账号状态（机器人尚未上报心跳）</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
