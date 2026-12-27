<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { AdminAuthError, api, downloadApi } from './api'
import { canManageFinance, normalizeRole, type AdminRole } from './roles'

const props = defineProps<{ role?: AdminRole }>()
const emit = defineEmits<{ logout: [] }>()

type DailyRow = {
  date: string
  paidOrders: number
  paidAmountCents: number
  refundedCents: number
  processingRefundCents: number
  netCents: number
}

type ChannelRow = {
  provider: string
  channel: string
  paidOrders: number
  paidAmountCents: number
}

type Anomaly = {
  type: string
  label: string
  orderId?: string
  refundId?: string
  user?: { id: string; username: string; displayName: string | null } | null
  planName?: string
  amountCents?: number
  detail: string
  createdAt: string
}

type Reconciliation = {
  generatedAt: string
  range: { from: string; to: string }
  summary: {
    paidOrders: number
    paidAmountCents: number
    refundedCents: number
    processingRefundCents: number
    netCents: number
  }
  daily: DailyRow[]
  channels: ChannelRow[]
  anomalies: Anomaly[]
}

type BillItem = {
  line: number
  merchantNo: string
  providerNo: string
  amountCents: number
  status: string
  tradeTime: string
  matched: boolean
  matchedOrderId: string | null
  matchedRefundId?: string
  orderStatus: string | null
  issues: string[]
}

type BillResult = {
  kind: string
  filename: string
  total: number
  matched: number
  mismatched: number
  notFound: number
  warnings: string[]
  items: BillItem[]
}

function localDateKey(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const today = new Date()
const defaultFrom = new Date(today.getTime() - 29 * 24 * 60 * 60 * 1000)

const activeTab = ref<'recon' | 'bill'>('recon')
const from = ref(localDateKey(defaultFrom))
const to = ref(localDateKey(today))
const loading = ref(false)
const error = ref('')
const notice = ref('')
const data = ref<Reconciliation | null>(null)
const exporting = ref('')
const syncingRefundId = ref('')

const billKind = ref<'auto' | 'transactions' | 'refunds'>('auto')
const billFile = ref<File | null>(null)
const billLoading = ref(false)
const billError = ref('')
const billResult = ref<BillResult | null>(null)

const role = computed(() => normalizeRole(props.role))
const canFinance = computed(() => canManageFinance(role.value))

function yuan(cents?: number) {
  return `¥${(Number(cents || 0) / 100).toFixed(2)}`
}

function when(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

function userText(user?: Anomaly['user']) {
  if (!user) return '—'
  return user.displayName || user.username
}

function channelLabel(provider: string, channel: string) {
  if (provider === 'mock') return '模拟支付'
  if (channel === 'native') return '微信 Native 扫码'
  if (channel === 'h5') return '微信 H5'
  if (channel === 'jsapi') return '公众号 JSAPI'
  if (channel === 'miniprogram') return '小程序支付'
  if (provider === 'wechat') return '微信支付'
  return channel ? `${provider} / ${channel}` : provider
}

function fail(err: unknown) {
  if (err instanceof AdminAuthError) {
    emit('logout')
    return
  }
  error.value = err instanceof Error ? err.message : '请求失败'
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const params = new URLSearchParams()
    if (from.value) params.set('from', from.value)
    if (to.value) params.set('to', to.value)
    data.value = await api<Reconciliation>(`/api/admin/finance/reconciliation?${params.toString()}`)
  } catch (err) {
    fail(err)
  } finally {
    loading.value = false
  }
}

function exportDays(): number {
  const start = new Date(`${from.value}T00:00:00`)
  const end = new Date(`${to.value}T00:00:00`)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return 30
  return Math.min(366, Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000) + 1))
}

async function exportFile(kind: 'orders' | 'users' | 'revenue') {
  if (exporting.value) return
  exporting.value = kind
  error.value = ''
  notice.value = ''
  try {
    if (kind === 'orders') {
      await downloadApi('/api/admin/exports/orders?sort=recent_created', 'orders.csv')
    } else if (kind === 'users') {
      await downloadApi('/api/admin/exports/users?sort=recent_login', 'users.csv')
    } else {
      await downloadApi(`/api/admin/exports/revenue?days=${exportDays()}`, 'revenue.csv')
    }
    notice.value = '导出已完成，请查看浏览器下载'
  } catch (err) {
    fail(err)
  } finally {
    exporting.value = ''
  }
}

async function syncRefund(refundId: string) {
  if (syncingRefundId.value) return
  syncingRefundId.value = refundId
  error.value = ''
  notice.value = ''
  try {
    const refund = await api<{ status: string }>(`/api/admin/billing/refunds/${refundId}/sync`, {
      method: 'POST'
    })
    const label = refund.status === 'succeeded' ? '已成功' : refund.status === 'failed' ? '已失败' : '处理中'
    notice.value = `退款单 ${refundId} 同步完成：${label}`
    await load()
  } catch (err) {
    fail(err)
  } finally {
    syncingRefundId.value = ''
  }
}

function onBillFile(event: Event) {
  const input = event.target as HTMLInputElement
  billFile.value = input.files?.[0] || null
  billResult.value = null
  billError.value = ''
}

async function submitBill() {
  if (!billFile.value || billLoading.value) return
  billLoading.value = true
  billError.value = ''
  billResult.value = null
  try {
    const content = await billFile.value.text()
    if (!content.trim()) {
      billError.value = '账单文件为空'
      return
    }
    billResult.value = await api<BillResult>('/api/admin/finance/wechat-bill/verify', {
      method: 'POST',
      body: JSON.stringify({
        filename: billFile.value.name,
        kind: billKind.value,
        content
      })
    })
  } catch (err) {
    if (err instanceof AdminAuthError) {
      emit('logout')
      return
    }
    billError.value = err instanceof Error ? err.message : '账单核对失败'
  } finally {
    billLoading.value = false
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <section>
    <div class="section-head">
      <div>
        <h2>财务对账</h2>
        <p v-if="data" class="muted">对账区间 {{ data.range.from }} 至 {{ data.range.to }} · 生成于 {{ when(data.generatedAt) }}</p>
      </div>
      <div class="tab-row" style="margin-bottom: 0">
        <button type="button" :class="{ ghost: activeTab !== 'recon' }" @click="activeTab = 'recon'">对账汇总</button>
        <button type="button" :class="{ ghost: activeTab !== 'bill' }" @click="activeTab = 'bill'">微信账单核对</button>
      </div>
    </div>
    <p class="error">{{ error }}</p>
    <p v-if="notice" class="notice">{{ notice }}</p>

    <template v-if="activeTab === 'recon'">
      <form class="filters" @submit.prevent="load">
        <label>开始日期 <input v-model="from" type="date" /></label>
        <label>结束日期 <input v-model="to" type="date" /></label>
        <div class="actions">
          <button type="submit" :disabled="loading">{{ loading ? '加载中…' : '查询' }}</button>
          <button type="button" class="ghost" :disabled="loading" @click="load">刷新</button>
        </div>
        <div v-if="canFinance" class="actions">
          <button type="button" class="ghost" :disabled="Boolean(exporting)" @click="exportFile('orders')">
            {{ exporting === 'orders' ? '导出中…' : '导出订单 CSV' }}
          </button>
          <button type="button" class="ghost" :disabled="Boolean(exporting)" @click="exportFile('users')">
            {{ exporting === 'users' ? '导出中…' : '导出用户 CSV' }}
          </button>
          <button type="button" class="ghost" :disabled="Boolean(exporting)" @click="exportFile('revenue')">
            {{ exporting === 'revenue' ? '导出中…' : '导出收入 CSV' }}
          </button>
        </div>
      </form>
      <p v-if="!canFinance" class="muted small">CSV 导出与账单导入仅超级管理员 / 财务角色可用。</p>

      <template v-if="data">
        <div class="kpi-grid kpi-grid-5">
          <div class="kpi-card"><span>支付订单数</span><strong>{{ data.summary.paidOrders }}</strong></div>
          <div class="kpi-card ok"><span>实付金额</span><strong>{{ yuan(data.summary.paidAmountCents) }}</strong></div>
          <div class="kpi-card danger"><span>已退款（成功）</span><strong>{{ yuan(data.summary.refundedCents) }}</strong></div>
          <div class="kpi-card warn"><span>退款处理中</span><strong>{{ yuan(data.summary.processingRefundCents) }}</strong></div>
          <div class="kpi-card accent"><span>净收入</span><strong>{{ yuan(data.summary.netCents) }}</strong></div>
        </div>

        <h3>异常监控（{{ data.anomalies.length }}）</h3>
        <p v-if="!data.anomalies.length" class="muted">未发现异常</p>
        <div v-else class="anomaly-list">
          <div v-for="(item, index) in data.anomalies" :key="`${item.type}-${item.orderId || item.refundId || index}`" class="anomaly-item">
            <strong>{{ item.label }}</strong>
            <p>
              用户：{{ userText(item.user) }}
              <template v-if="item.planName"> · 商品：{{ item.planName }}</template>
              <template v-if="item.amountCents != null"> · 金额：{{ yuan(item.amountCents) }}</template>
            </p>
            <p class="muted">{{ item.detail }}</p>
            <p class="muted small">
              订单 <code>{{ item.orderId || '—' }}</code>
              <template v-if="item.refundId"> · 退款单 <code>{{ item.refundId }}</code></template>
              · {{ when(item.createdAt) }}
            </p>
            <div v-if="canFinance && item.type === 'refund_processing_timeout' && item.refundId" class="actions">
              <button
                type="button"
                class="ghost"
                :disabled="syncingRefundId === item.refundId"
                @click="syncRefund(item.refundId || '')"
              >{{ syncingRefundId === item.refundId ? '同步中…' : '同步微信退款状态' }}</button>
            </div>
          </div>
        </div>

        <h3>支付渠道汇总</h3>
        <p v-if="!data.channels.length" class="muted">区间内没有已支付订单</p>
        <div v-else class="table-wrap">
          <table class="data-table compact">
            <thead>
              <tr><th>提供方</th><th>渠道</th><th>订单数</th><th>实付金额</th></tr>
            </thead>
            <tbody>
              <tr v-for="row in data.channels" :key="`${row.provider}-${row.channel}`">
                <td>{{ row.provider }}</td>
                <td>{{ channelLabel(row.provider, row.channel) }}</td>
                <td>{{ row.paidOrders }}</td>
                <td>{{ yuan(row.paidAmountCents) }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h3>每日明细</h3>
        <div class="table-wrap">
          <table class="data-table compact">
            <thead>
              <tr>
                <th>日期</th>
                <th>支付订单</th>
                <th>实付金额</th>
                <th>已退款</th>
                <th>退款处理中</th>
                <th>净收入</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in [...data.daily].reverse()" :key="row.date">
                <td>{{ row.date }}</td>
                <td>{{ row.paidOrders }}</td>
                <td>{{ yuan(row.paidAmountCents) }}</td>
                <td>{{ yuan(row.refundedCents) }}</td>
                <td>{{ yuan(row.processingRefundCents) }}</td>
                <td><strong>{{ yuan(row.netCents) }}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
      <p v-else-if="loading" class="muted">加载中…</p>
    </template>

    <template v-else>
      <p class="muted">
        上传微信支付商户平台导出的「交易账单」或「退款账单」CSV，系统会按商户订单号 / 退款单号匹配本地订单，并核对金额与状态。
      </p>
      <template v-if="canFinance">
        <div class="split-2">
          <label>账单类型
            <select v-model="billKind">
              <option value="auto">自动识别</option>
              <option value="transactions">交易账单</option>
              <option value="refunds">退款账单</option>
            </select>
          </label>
          <label>账单文件（CSV / TXT）
            <input type="file" accept=".csv,.txt,.CSV,.TXT" @change="onBillFile" />
          </label>
        </div>
        <div class="actions">
          <button type="button" :disabled="!billFile || billLoading" @click="submitBill">
            {{ billLoading ? '核对中…' : '开始核对' }}
          </button>
        </div>
      </template>
      <p v-else class="muted">账单导入仅超级管理员 / 财务角色可用。</p>
      <p class="error">{{ billError }}</p>

      <template v-if="billResult">
        <h3>核对结果</h3>
        <div class="summary-bar">
          <span>类型 <strong>{{ billResult.kind === 'refunds' ? '退款账单' : '交易账单' }}</strong></span>
          <span>文件 <strong>{{ billResult.filename || '—' }}</strong></span>
          <span>共 <strong>{{ billResult.total }}</strong> 条</span>
          <span class="ok">一致 <strong>{{ billResult.matched }}</strong></span>
          <span :class="{ down: billResult.mismatched > 0 }">不一致 <strong>{{ billResult.mismatched }}</strong></span>
          <span :class="{ down: billResult.notFound > 0 }">未匹配 <strong>{{ billResult.notFound }}</strong></span>
        </div>
        <div v-if="billResult.warnings.length" class="notice">
          <p v-for="(warning, index) in billResult.warnings" :key="index">{{ warning }}</p>
        </div>
        <div v-if="billResult.items.length" class="table-wrap">
          <table class="data-table compact">
            <thead>
              <tr>
                <th>行号</th>
                <th>商户单号</th>
                <th>微信单号</th>
                <th>金额</th>
                <th>账单状态</th>
                <th>交易时间</th>
                <th>系统订单</th>
                <th>核对结果</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in billResult.items" :key="`${item.line}-${item.merchantNo}`">
                <td>{{ item.line }}</td>
                <td><code>{{ item.merchantNo || '—' }}</code></td>
                <td><code>{{ item.providerNo || '—' }}</code></td>
                <td>{{ yuan(item.amountCents) }}</td>
                <td>{{ item.status || '—' }}</td>
                <td>{{ item.tradeTime || '—' }}</td>
                <td><code>{{ item.matchedOrderId || '—' }}</code></td>
                <td>
                  <span class="tag" :class="item.matched ? 'ok' : 'danger'">{{ item.matched ? '一致' : '异常' }}</span>
                  <span v-if="item.issues.length" class="muted small">{{ item.issues.join('；') }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </template>
  </section>
</template>
