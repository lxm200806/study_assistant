<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { AdminAuthError, api } from './api'

const emit = defineEmits<{ logout: [] }>()

type AuditRow = {
  id: string
  actorId: string | null
  actor: string
  action: string
  target: string
  detail: unknown
  ip: string
  createdAt: string
}

type AuditResponse = {
  total: number
  page: number
  limit: number
  actions: string[]
  items: AuditRow[]
}

const actionLabels: Record<string, string> = {
  'admin.billing.order.refund': '订单退款',
  'admin.plan.patch': '修改套餐',
  'admin.entitlements.grant': '发放权益',
  'admin.entitlements.revoke': '撤销权益',
  'admin.credits.grant': '发放 AI 点数',
  'zhidou.adjust': '调整知豆',
  'user.rename': '修改用户昵称',
  'user.class_owner': '修改班级群主资格',
  'user.class_group_quota': '修改可创建班级数',
  'user.disable': '禁用账号',
  'user.enable': '解除禁用',
  'user.phone': '修改手机号',
  'user.meta': '修改用户备注/标签',
  'user.admin_role': '修改管理员角色',
  'user.logout_all': '强制下线全部设备',
  'user.merge': '合并账号',
  'finance.wechat_bill.verify': '核对微信账单',
  'export.orders': '导出订单 CSV',
  'export.users': '导出用户 CSV',
  'export.revenue': '导出收入 CSV',
  'feedback.update': '处理用户反馈'
}

const pageSize = 50
const query = ref('')
const action = ref('')
const actorId = ref('')
const target = ref('')
const from = ref('')
const to = ref('')
const page = ref(1)
const total = ref(0)
const actions = ref<string[]>([])
const items = ref<AuditRow[]>([])
const loading = ref(false)
const error = ref('')

const totalPages = () => Math.max(1, Math.ceil(total.value / pageSize))

function when(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

function actionLabel(code: string) {
  return actionLabels[code] || code
}

function detailText(value: unknown) {
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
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
    if (action.value) params.set('action', action.value)
    if (actorId.value.trim()) params.set('actorId', actorId.value.trim())
    if (target.value.trim()) params.set('target', target.value.trim())
    if (from.value) params.set('from', from.value)
    if (to.value) params.set('to', to.value)
    params.set('page', String(page.value))
    params.set('limit', String(pageSize))
    const data = await api<AuditResponse>(`/api/admin/audit?${params.toString()}`)
    items.value = data.items || []
    total.value = data.total || 0
    actions.value = data.actions || []
  } catch (err) {
    fail(err)
  } finally {
    loading.value = false
  }
}

function resetFilters() {
  query.value = ''
  action.value = ''
  actorId.value = ''
  target.value = ''
  from.value = ''
  to.value = ''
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
    <h2>审计日志</h2>
    <form class="filters" @submit.prevent="load(true)">
      <label>关键词 <input v-model="query" placeholder="操作 / 目标 / 操作人账号" /></label>
      <label>操作类型
        <select v-model="action" @change="load(true)">
          <option value="">全部操作</option>
          <option v-for="code in actions" :key="code" :value="code">{{ actionLabel(code) }}（{{ code }}）</option>
        </select>
      </label>
      <label>操作人 ID <input v-model="actorId" placeholder="用户 ID" /></label>
      <label>目标 <input v-model="target" placeholder="目标用户 / 订单 / ID" /></label>
      <label>开始日期 <input v-model="from" type="date" /></label>
      <label>结束日期 <input v-model="to" type="date" /></label>
      <div class="actions">
        <button type="submit" :disabled="loading">{{ loading ? '加载中…' : '查询' }}</button>
        <button type="button" class="ghost" :disabled="loading" @click="resetFilters">重置</button>
      </div>
    </form>
    <p class="error">{{ error }}</p>

    <div class="summary-bar">
      <span>共 <strong>{{ total }}</strong> 条审计记录</span>
    </div>

    <div v-if="items.length" class="table-wrap">
      <table class="data-table compact">
        <thead>
          <tr>
            <th>时间</th>
            <th>操作人</th>
            <th>操作</th>
            <th>目标</th>
            <th>IP</th>
            <th>详情</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in items" :key="row.id">
            <td>{{ when(row.createdAt) }}</td>
            <td>
              <strong>{{ row.actor || '未知' }}</strong>
              <span class="muted small"><code>{{ row.actorId || '—' }}</code></span>
            </td>
            <td>
              <span>{{ actionLabel(row.action) }}</span>
              <span class="muted small"><code>{{ row.action }}</code></span>
            </td>
            <td><code>{{ row.target || '—' }}</code></td>
            <td>{{ row.ip || '—' }}</td>
            <td>
              <details v-if="row.detail">
                <summary>查看</summary>
                <pre style="white-space: pre-wrap; word-break: break-all; background: #f4f6f8; padding: 0.5rem; border-radius: 6px; font-size: 0.78rem; max-height: 16rem; overflow: auto">{{ detailText(row.detail) }}</pre>
              </details>
              <span v-else class="muted">—</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else-if="!loading" class="muted">没有找到审计记录</p>

    <div class="pager">
      <button class="ghost" type="button" :disabled="page <= 1 || loading" @click="goPage(page - 1)">上一页</button>
      <span class="muted">第 {{ page }} / {{ totalPages() }} 页 · 共 {{ total }} 条</span>
      <button class="ghost" type="button" :disabled="page >= totalPages() || loading" @click="goPage(page + 1)">下一页</button>
    </div>
  </section>
</template>
