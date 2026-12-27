<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { AdminAuthError, api } from './api'
import { canManageFeedback, normalizeRole, type AdminRole } from './roles'

const props = defineProps<{ role?: AdminRole }>()
const emit = defineEmits<{ logout: [] }>()

type FeedbackUser = {
  id: string
  username: string
  nickname: string
  phone: string | null
}

type FeedbackRow = {
  id: string
  userId: string | null
  category: string
  content: string
  contact: string
  status: string
  adminNote: string
  createdAt: string
  updatedAt: string
  resolvedAt: string | null
  user: FeedbackUser | null
}

type FeedbackResponse = {
  total: number
  page: number
  limit: number
  counts: Record<string, number>
  items: FeedbackRow[]
}

const categoryLabels: Record<string, string> = {
  bug: '故障 / Bug',
  suggestion: '功能建议',
  content: '内容问题',
  payment: '支付问题',
  other: '其他'
}

const statusLabels: Record<string, string> = {
  open: '待处理',
  processing: '处理中',
  resolved: '已解决',
  closed: '已关闭'
}

const pageSize = 20
const query = ref('')
const status = ref('all')
const page = ref(1)
const total = ref(0)
const counts = ref<Record<string, number>>({})
const items = ref<FeedbackRow[]>([])
const loading = ref(false)
const error = ref('')
const notice = ref('')
const selected = ref<FeedbackRow | null>(null)
const detailRef = ref<HTMLElement | null>(null)
const editStatus = ref('open')
const editNote = ref('')
const saving = ref(false)

const role = computed(() => normalizeRole(props.role))
const canEdit = computed(() => canManageFeedback(role.value))

const totalPages = () => Math.max(1, Math.ceil(total.value / pageSize))

function when(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

function categoryLabel(code: string) {
  return categoryLabels[code] || code
}

function statusLabel(code: string) {
  return statusLabels[code] || code
}

function statusClass(code: string) {
  if (code === 'resolved') return 'ok'
  if (code === 'closed') return ''
  if (code === 'processing') return 'warn'
  return 'danger'
}

function fail(err: unknown) {
  if (err instanceof AdminAuthError) {
    emit('logout')
    return
  }
  error.value = err instanceof Error ? err.message : '请求失败'
}

async function load(resetPage = false) {
  if (resetPage) page.value = 1
  loading.value = true
  error.value = ''
  try {
    const params = new URLSearchParams()
    if (query.value.trim()) params.set('q', query.value.trim())
    params.set('status', status.value)
    params.set('page', String(page.value))
    params.set('limit', String(pageSize))
    const data = await api<FeedbackResponse>(`/api/admin/feedback?${params.toString()}`)
    items.value = data.items || []
    total.value = data.total || 0
    counts.value = data.counts || {}
    if (selected.value) {
      const refreshed = items.value.find(row => row.id === selected.value?.id)
      if (refreshed) selectRow(refreshed)
    }
  } catch (err) {
    fail(err)
  } finally {
    loading.value = false
  }
}

function selectRow(row: FeedbackRow) {
  selected.value = row
  editStatus.value = row.status
  editNote.value = row.adminNote || ''
}

function pickRow(row: FeedbackRow) {
  notice.value = ''
  selectRow(row)
  void nextTick(() => {
    detailRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  })
}

async function saveSelected() {
  if (!selected.value || saving.value) return
  saving.value = true
  error.value = ''
  notice.value = ''
  try {
    const updated = await api<FeedbackRow>(`/api/admin/feedback/${selected.value.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: editStatus.value, adminNote: editNote.value.trim() })
    })
    selected.value = updated
    editStatus.value = updated.status
    editNote.value = updated.adminNote || ''
    notice.value = '反馈已更新'
    await load(false)
  } catch (err) {
    fail(err)
  } finally {
    saving.value = false
  }
}

function resetFilters() {
  query.value = ''
  status.value = 'all'
  void load(true)
}

function goPage(next: number) {
  if (next < 1 || next > totalPages()) return
  page.value = next
  void load(false)
}

onMounted(() => {
  void load(true)
})
</script>

<template>
  <section>
    <h2>用户反馈与工单</h2>
    <form class="filters" @submit.prevent="load(true)">
      <label>搜索 <input v-model="query" placeholder="反馈内容 / 联系方式 / 用户账号 / 手机号" /></label>
      <label>状态
        <select v-model="status" @change="load(true)">
          <option value="all">全部（{{ Object.values(counts).reduce((sum, n) => sum + n, 0) }}）</option>
          <option value="open">待处理（{{ counts.open || 0 }}）</option>
          <option value="processing">处理中（{{ counts.processing || 0 }}）</option>
          <option value="resolved">已解决（{{ counts.resolved || 0 }}）</option>
          <option value="closed">已关闭（{{ counts.closed || 0 }}）</option>
        </select>
      </label>
      <div class="actions">
        <button type="submit" :disabled="loading">{{ loading ? '加载中…' : '查询' }}</button>
        <button type="button" class="ghost" :disabled="loading" @click="resetFilters">重置</button>
      </div>
    </form>
    <p class="error">{{ error }}</p>

    <div v-if="items.length" class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>提交时间</th>
            <th>用户</th>
            <th>分类</th>
            <th>反馈内容</th>
            <th>联系方式</th>
            <th>状态</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in items"
            :key="row.id"
            class="clickable-row"
            :class="{ selected: selected?.id === row.id }"
            @click="pickRow(row)"
          >
            <td>{{ when(row.createdAt) }}</td>
            <td>
              <template v-if="row.user">
                <strong>{{ row.user.nickname }}</strong>
                <span class="muted small">{{ row.user.username }}<template v-if="row.user.phone"> · {{ row.user.phone }}</template></span>
              </template>
              <span v-else class="muted">已注销 / 未知用户</span>
            </td>
            <td><span class="tag">{{ categoryLabel(row.category) }}</span></td>
            <td class="ua-cell">{{ row.content.length > 80 ? `${row.content.slice(0, 80)}…` : row.content }}</td>
            <td>{{ row.contact || '—' }}</td>
            <td><span class="tag" :class="statusClass(row.status)">{{ statusLabel(row.status) }}</span></td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else-if="!loading" class="muted">还没有用户反馈</p>

    <div class="pager">
      <button class="ghost" type="button" :disabled="page <= 1 || loading" @click="goPage(page - 1)">上一页</button>
      <span class="muted">第 {{ page }} / {{ totalPages() }} 页 · 共 {{ total }} 条</span>
      <button class="ghost" type="button" :disabled="page >= totalPages() || loading" @click="goPage(page + 1)">下一页</button>
    </div>
  </section>

  <section v-if="selected" ref="detailRef">
    <div class="detail-head">
      <div>
        <h2>反馈详情</h2>
        <p class="muted">提交于 {{ when(selected.createdAt) }} · 更新于 {{ when(selected.updatedAt) }}</p>
      </div>
      <button class="ghost" type="button" @click="selected = null">关闭详情</button>
    </div>
    <p class="error">{{ error }}</p>
    <p v-if="notice" class="notice">{{ notice }}</p>

    <div class="info-grid">
      <div><span>分类</span><strong><span class="tag">{{ categoryLabel(selected.category) }}</span></strong></div>
      <div><span>当前状态</span><strong><span class="tag" :class="statusClass(selected.status)">{{ statusLabel(selected.status) }}</span></strong></div>
      <div>
        <span>提交用户</span>
        <strong>
          <template v-if="selected.user">{{ selected.user.nickname }}（{{ selected.user.username }}）</template>
          <template v-else>已注销 / 未知用户</template>
        </strong>
      </div>
      <div><span>手机号</span><strong>{{ selected.user?.phone || '未绑定' }}</strong></div>
      <div><span>联系方式</span><strong>{{ selected.contact || '未填写' }}</strong></div>
      <div><span>解决时间</span><strong>{{ when(selected.resolvedAt) }}</strong></div>
    </div>

    <h3>反馈内容</h3>
    <div class="summary-box" style="white-space: pre-wrap">{{ selected.content }}</div>

    <h3>处理</h3>
    <p v-if="!canEdit" class="muted">当前角色只能查看反馈，处理反馈需要超级管理员 / 运营 / 客服角色。</p>
    <template v-else>
      <div class="split-2">
        <label>处理状态
          <select v-model="editStatus">
            <option value="open">待处理</option>
            <option value="processing">处理中</option>
            <option value="resolved">已解决</option>
            <option value="closed">已关闭</option>
          </select>
        </label>
        <label>处理备注
          <textarea v-model="editNote" maxlength="1000" placeholder="记录处理过程或回复内容" />
        </label>
      </div>
      <div class="actions">
        <button type="button" :disabled="saving" @click="saveSelected">{{ saving ? '保存中…' : '保存处理结果' }}</button>
      </div>
    </template>
    <p v-if="!canEdit && selected.adminNote" class="muted">处理备注：{{ selected.adminNote }}</p>
  </section>
</template>
