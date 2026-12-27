<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { AdminAuthError, api, downloadApi } from './api'
import { canManageFinance, normalizeRole, type AdminRole } from './roles'

const props = defineProps<{ role?: AdminRole }>()
const emit = defineEmits<{ logout: [] }>()

type OrderUser = {
  id: string
  username: string
  displayName: string | null
  nickname: string
  phone: string | null
  isGuest: boolean
}

type OrderRow = {
  id: string
  planCode: string
  planName: string
  planKind: string
  planSubject: string
  planDays: number
  amountCents: number
  refundedCents: number
  refundableCents: number
  status: string
  provider: string
  channel: string | null
  outTradeNo: string | null
  providerOrderId: string | null
  classGroupId: string | null
  classVipQuantity: number | null
  createdAt: string
  paidAt: string | null
  user: OrderUser
}

type OrderListResponse = {
  total: number
  page: number
  limit: number
  summary: {
    paidCount: number
    paidAmountCents: number
    refundedAmountCents: number
  }
  items: OrderRow[]
}

type OrderRefund = {
  id: string
  outRefundNo: string
  amountCents: number
  status: string
  provider: string
  providerRefundId: string | null
  reason: string
  failureReason: string
  createdAt: string
  succeededAt: string | null
}

type OrderDetail = Omit<OrderRow, 'planKind' | 'planSubject' | 'planDays' | 'user'> & {
  payAppId: string | null
  prepayId: string | null
  payerOpenId: string | null
  codeUrl: string | null
  h5Url: string | null
  payExpiresAt: string | null
  closedAt: string | null
  planSnapshot: unknown
  user: OrderUser & {
    createdAt: string
    lastLoginAt: string | null
    lastLoginSource: string | null
  }
  plan: {
    code: string
    name: string
    kind: string
    subject: string
    description: string
    days: number
    priceCents: number
    creditAmount: number
    permissions: Array<{ permissionKey: string; limitValue: number | null; period: string | null }>
  }
  classGroup: { id: string; name: string; inviteCode: string } | null
  refunds: OrderRefund[]
}

const pageSize = 20
const query = ref('')
const statusFilter = ref('')
const sort = ref<'recent_created' | 'recent_paid' | 'amount_desc'>('recent_created')
const page = ref(1)
const total = ref(0)
const summary = ref({ paidCount: 0, paidAmountCents: 0, refundedAmountCents: 0 })
const results = ref<OrderRow[]>([])
const listLoading = ref(false)
const order = ref<OrderDetail | null>(null)
const detailRef = ref<HTMLElement | null>(null)
const error = ref('')
const notice = ref('')

const refundOpen = ref(false)
const refundAmountYuan = ref('')
const refundReason = ref('')
const refundPassword = ref('')
const refundCode = ref('')
const refundError = ref('')
const refunding = ref(false)
const exporting = ref(false)

const canRefund = computed(() => canManageFinance(normalizeRole(props.role)))

const totalPages = () => Math.max(1, Math.ceil(total.value / pageSize))

function when(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

function yuan(cents: number) {
  return `¥${(Number(cents || 0) / 100).toFixed(2)}`
}

function channelLabel(row: { provider: string; channel: string | null }) {
  if (row.provider === 'mock') return '模拟支付'
  if (row.channel === 'native') return '微信 Native 扫码'
  if (row.channel === 'h5') return '微信 H5'
  if (row.channel === 'jsapi') return '公众号 JSAPI'
  if (row.channel === 'miniprogram') return '小程序支付'
  if (row.provider === 'wechat') return '微信支付'
  return row.provider || '—'
}

function orderStateText(status: string, refundedCents = 0, amountCents = 0) {
  if (status === 'pending') return '待支付'
  if (status === 'closed') return '已关闭'
  if (status === 'paid') {
    if (amountCents > 0 && refundedCents >= amountCents) return '已退款'
    if (refundedCents > 0) return '部分退款'
    return '已支付'
  }
  return status
}

function orderStateClass(status: string, refundedCents = 0, amountCents = 0) {
  if (status === 'paid') {
    if (amountCents > 0 && refundedCents >= amountCents) return 'danger'
    if (refundedCents > 0) return 'warn'
    return 'ok'
  }
  if (status === 'pending') return 'warn'
  return ''
}

function refundStatusText(status: string) {
  if (status === 'processing') return '处理中'
  if (status === 'succeeded') return '已成功'
  if (status === 'failed') return '失败'
  return status
}

function refundStatusClass(status: string) {
  if (status === 'succeeded') return 'ok'
  if (status === 'failed') return 'danger'
  return 'warn'
}

function snapshotText(value: unknown) {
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

async function loadOrders(resetPage = false) {
  if (resetPage) page.value = 1
  error.value = ''
  listLoading.value = true
  try {
    const params = new URLSearchParams()
    if (query.value.trim()) params.set('q', query.value.trim())
    if (statusFilter.value) params.set('status', statusFilter.value)
    params.set('sort', sort.value)
    params.set('page', String(page.value))
    params.set('limit', String(pageSize))
    const data = await api<OrderListResponse>(`/api/admin/orders?${params.toString()}`)
    results.value = data.items || []
    total.value = data.total || 0
    summary.value = data.summary || { paidCount: 0, paidAmountCents: 0, refundedAmountCents: 0 }
  } catch (err) {
    fail(err)
  } finally {
    listLoading.value = false
  }
}

function resetFilters() {
  query.value = ''
  statusFilter.value = ''
  sort.value = 'recent_created'
  void loadOrders(true)
}

function goPage(next: number) {
  if (next < 1 || next > totalPages()) return
  page.value = next
  void loadOrders(false)
}

async function openOrder(id: string) {
  error.value = ''
  try {
    order.value = await api<OrderDetail>(`/api/admin/orders/${id}`)
    await nextTick()
    detailRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  } catch (err) {
    fail(err)
  }
}

function openRefund() {
  if (!order.value || order.value.status !== 'paid' || order.value.refundableCents <= 0) return
  refundAmountYuan.value = (order.value.refundableCents / 100).toFixed(2)
  refundReason.value = ''
  refundPassword.value = ''
  refundCode.value = ''
  refundError.value = ''
  refundOpen.value = true
}

function closeRefund() {
  if (refunding.value) return
  refundOpen.value = false
  refundPassword.value = ''
  refundCode.value = ''
  refundError.value = ''
}

async function exportOrders() {
  if (exporting.value) return
  exporting.value = true
  error.value = ''
  try {
    const params = new URLSearchParams()
    if (query.value.trim()) params.set('q', query.value.trim())
    if (statusFilter.value) params.set('status', statusFilter.value)
    params.set('sort', sort.value)
    await downloadApi(`/api/admin/exports/orders?${params.toString()}`, 'orders.csv')
    notice.value = '订单 CSV 已导出'
  } catch (err) {
    fail(err)
  } finally {
    exporting.value = false
  }
}

async function submitRefund() {
  if (!order.value || refunding.value) return
  refundError.value = ''
  const password = refundPassword.value
  if (password.length === 0) {
    refundError.value = '请输入管理员密码'
    return
  }
  const totp = refundCode.value.trim()
  if (totp.length > 0 && !/^\d{6}$/.test(totp)) {
    refundError.value = '两步验证码应为 6 位数字'
    return
  }
  const raw = refundAmountYuan.value.trim()
  let amountCents = order.value.refundableCents
  if (raw.length > 0) {
    const value = Number(raw)
    if (!Number.isFinite(value) || value <= 0) {
      refundError.value = '请输入正确的退款金额'
      return
    }
    amountCents = Math.round(value * 100)
    if (amountCents <= 0) {
      refundError.value = '请输入正确的退款金额'
      return
    }
  }
  if (amountCents > order.value.refundableCents) {
    refundError.value = `最多可退 ${yuan(order.value.refundableCents)}`
    return
  }

  const orderId = order.value.id
  refunding.value = true
  try {
    await api(`/api/admin/billing/orders/${orderId}/refund`, {
      method: 'POST',
      body: JSON.stringify({
        password,
        ...(totp ? { code: totp } : {}),
        amountCents,
        reason: refundReason.value.trim()
      })
    })
    refundOpen.value = false
    refundPassword.value = ''
    refundCode.value = ''
    refundAmountYuan.value = ''
    refundReason.value = ''
    notice.value = '退款已提交，正在刷新订单状态'
    await Promise.all([openOrder(orderId), loadOrders(false)])
  } catch (err) {
    if (err instanceof AdminAuthError) {
      emit('logout')
      return
    }
    refundError.value = err instanceof Error ? err.message : '退款失败'
  } finally {
    refunding.value = false
  }
}

onMounted(() => {
  void loadOrders(true)
})
</script>

<template>
  <section>
    <h2>订单管理</h2>
    <form class="filters" @submit.prevent="loadOrders(true)">
      <label>搜索订单
        <input v-model="query" placeholder="订单号 / 用户昵称 / 账号 / 手机号 / 套餐" />
      </label>
      <label>状态
        <select v-model="statusFilter" @change="loadOrders(true)">
          <option value="">全部状态</option>
          <option value="paid">已支付</option>
          <option value="pending">待支付</option>
          <option value="closed">已关闭</option>
        </select>
      </label>
      <label>排序
        <select v-model="sort" @change="loadOrders(true)">
          <option value="recent_created">最近下单优先（默认）</option>
          <option value="recent_paid">最近支付优先</option>
          <option value="amount_desc">金额从高到低</option>
        </select>
      </label>
      <div class="actions">
        <button type="submit" :disabled="listLoading">{{ listLoading ? '加载中…' : '搜索' }}</button>
        <button type="button" class="ghost" :disabled="listLoading" @click="resetFilters">重置</button>
        <button v-if="canRefund" type="button" class="ghost" :disabled="exporting" @click="exportOrders">
          {{ exporting ? '导出中…' : '导出 CSV' }}
        </button>
      </div>
    </form>
    <p class="error">{{ error }}</p>
    <p v-if="notice" class="notice">{{ notice }}</p>

    <div class="summary-bar">
      <span>筛选结果 <strong>{{ total }}</strong> 笔</span>
      <span>已支付 <strong>{{ summary.paidCount }}</strong> 笔</span>
      <span>实付 <strong>{{ yuan(summary.paidAmountCents) }}</strong></span>
      <span>已退款 <strong>{{ yuan(summary.refundedAmountCents) }}</strong></span>
    </div>

    <div v-if="results.length" class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>下单时间</th>
            <th>付款人</th>
            <th>商品</th>
            <th>金额</th>
            <th>渠道</th>
            <th>状态</th>
            <th>支付时间</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in results"
            :key="row.id"
            class="clickable-row"
            :class="{ selected: order?.id === row.id }"
            @click="openOrder(row.id)"
          >
            <td>
              <span>{{ when(row.createdAt) }}</span>
              <span class="muted small"><code>{{ row.id.slice(0, 8) }}</code></span>
            </td>
            <td>
              <strong>{{ row.user.nickname }}</strong>
              <span class="muted small">
                {{ row.user.username }}
                <span v-if="row.user.isGuest" class="tag warn">未绑定手机号</span>
              </span>
            </td>
            <td>
              <span>{{ row.planName }}</span>
              <span class="muted small">{{ row.planCode }}</span>
            </td>
            <td>
              <strong>{{ yuan(row.amountCents) }}</strong>
              <span v-if="row.refundedCents > 0" class="muted small">已退 {{ yuan(row.refundedCents) }}</span>
            </td>
            <td>{{ channelLabel(row) }}</td>
            <td>
              <span class="tag" :class="orderStateClass(row.status, row.refundedCents, row.amountCents)">
                {{ orderStateText(row.status, row.refundedCents, row.amountCents) }}
              </span>
            </td>
            <td>{{ when(row.paidAt) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else-if="!listLoading" class="muted">没有找到订单</p>

    <div class="pager">
      <button class="ghost" type="button" :disabled="page <= 1 || listLoading" @click="goPage(page - 1)">上一页</button>
      <span class="muted">第 {{ page }} / {{ totalPages() }} 页 · 共 {{ total }} 笔订单</span>
      <button class="ghost" type="button" :disabled="page >= totalPages() || listLoading" @click="goPage(page + 1)">下一页</button>
    </div>
  </section>

  <section v-if="order" ref="detailRef">
    <div class="detail-head">
      <div>
        <h2>订单详情</h2>
        <p class="muted">订单号 {{ order.id }}</p>
      </div>
      <div class="actions">
        <button class="ghost" type="button" :disabled="listLoading" @click="openOrder(order.id)">刷新订单</button>
        <button
          v-if="canRefund && order.status === 'paid' && order.refundableCents > 0"
          type="button"
          class="danger"
          @click="openRefund"
        >退款</button>
        <button class="ghost" type="button" @click="order = null">关闭详情</button>
      </div>
    </div>
    <p class="error">{{ error }}</p>

    <h3>订单信息</h3>
    <div class="info-grid">
      <div>
        <span>订单状态</span>
        <strong>
          <span class="tag" :class="orderStateClass(order.status, order.refundedCents, order.amountCents)">
            {{ orderStateText(order.status, order.refundedCents, order.amountCents) }}
          </span>
        </strong>
      </div>
      <div>
        <span>付款人</span>
        <strong>
          {{ order.user.nickname }}（{{ order.user.username }}）
          <span v-if="order.user.isGuest" class="tag warn">未绑定手机号</span>
        </strong>
      </div>
      <div><span>手机号</span><strong>{{ order.user.phone || '未绑定' }}</strong></div>
      <div><span>付款人注册时间</span><strong>{{ when(order.user.createdAt) }}</strong></div>
      <div><span>下单时间</span><strong>{{ when(order.createdAt) }}</strong></div>
      <div><span>支付时间</span><strong>{{ when(order.paidAt) }}</strong></div>
      <div><span>支付渠道</span><strong>{{ channelLabel(order) }}</strong></div>
      <div><span>支付提供方</span><strong>{{ order.provider }}</strong></div>
      <div><span>订单金额</span><strong>{{ yuan(order.amountCents) }}</strong></div>
      <div><span>已退款金额</span><strong>{{ yuan(order.refundedCents) }}</strong></div>
      <div><span>剩余可退</span><strong>{{ yuan(order.refundableCents) }}</strong></div>
      <div><span>商户订单号</span><code>{{ order.outTradeNo || '—' }}</code></div>
      <div><span>微信支付单号</span><code>{{ order.providerOrderId || '—' }}</code></div>
      <div v-if="order.payAppId"><span>支付 AppID</span><code>{{ order.payAppId }}</code></div>
      <div v-if="order.payerOpenId"><span>付款人 openid</span><code>{{ order.payerOpenId }}</code></div>
      <div v-if="order.classGroup">
        <span>关联班级</span>
        <strong>{{ order.classGroup.name }}（邀请码 {{ order.classGroup.inviteCode }}）</strong>
      </div>
      <div v-if="order.classVipQuantity"><span>激活码数量</span><strong>{{ order.classVipQuantity }}</strong></div>
    </div>

    <h3>购买内容</h3>
    <div class="info-grid">
      <div><span>套餐名称</span><strong>{{ order.planName }}</strong></div>
      <div><span>套餐编码</span><code>{{ order.planCode }}</code></div>
      <div><span>类型 / 学科</span><strong>{{ order.plan.kind }} · {{ order.plan.subject }}</strong></div>
      <div><span>有效天数</span><strong>{{ order.plan.days }} 天</strong></div>
      <div><span>当前标价</span><strong>{{ yuan(order.plan.priceCents) }}</strong></div>
      <div><span>赠送知豆</span><strong>{{ order.plan.creditAmount || 0 }}</strong></div>
    </div>
    <p v-if="order.plan.description" class="muted">{{ order.plan.description }}</p>
    <div v-if="order.plan.permissions.length" class="sub-list">
      <div v-for="perm in order.plan.permissions" :key="perm.permissionKey" class="sub-item">
        <code>{{ perm.permissionKey }}</code>
        <span class="muted">
          {{ perm.limitValue != null ? `额度 ${perm.limitValue}` : '不限次数' }} {{ perm.period || '' }}
        </span>
      </div>
    </div>
    <details v-if="order.planSnapshot" class="detail-raw">
      <summary>查看下单时的套餐快照</summary>
      <pre>{{ snapshotText(order.planSnapshot) }}</pre>
    </details>

    <h3>退款记录（{{ order.refunds.length }}）</h3>
    <p v-if="!order.refunds.length" class="muted">还没有退款记录</p>
    <div v-else class="table-wrap">
      <table class="data-table compact">
        <thead>
          <tr>
            <th>申请时间</th>
            <th>金额</th>
            <th>状态</th>
            <th>原因</th>
            <th>退款单号</th>
            <th>微信退款单号</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="refund in order.refunds" :key="refund.id">
            <td>
              {{ when(refund.createdAt) }}
              <span v-if="refund.succeededAt" class="muted small"><br />成功于 {{ when(refund.succeededAt) }}</span>
            </td>
            <td>{{ yuan(refund.amountCents) }}</td>
            <td>
              <span class="tag" :class="refundStatusClass(refund.status)">{{ refundStatusText(refund.status) }}</span>
              <span v-if="refund.failureReason" class="muted small"><br />{{ refund.failureReason }}</span>
            </td>
            <td>{{ refund.reason || '—' }}</td>
            <td><code>{{ refund.outRefundNo }}</code></td>
            <td><code>{{ refund.providerRefundId || '—' }}</code></td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-if="canRefund && order.status === 'paid' && order.refundableCents > 0" class="actions">
      <button type="button" class="danger" @click="openRefund">申请退款</button>
    </div>
  </section>

  <div v-if="refundOpen && order" class="modal-mask" role="dialog" aria-modal="true" aria-label="确认退款">
    <div class="modal">
      <h2>确认退款</h2>
      <p class="muted">订单 {{ order.id }}</p>
      <div class="summary-box">
        <p>付款人：{{ order.user.nickname }}（{{ order.user.username }}）</p>
        <p>购买内容：{{ order.planName }}</p>
        <p>订单金额：{{ yuan(order.amountCents) }} · 已退：{{ yuan(order.refundedCents) }} · 最多可退：{{ yuan(order.refundableCents) }}</p>
      </div>
      <label>退款金额（元）
        <input
          v-model="refundAmountYuan"
          type="number"
          min="0.01"
          :max="order.refundableCents / 100"
          step="0.01"
        />
      </label>
      <label>退款原因
        <input v-model="refundReason" maxlength="200" placeholder="例如：重复购买" />
      </label>
      <label>管理员密码（必须输入）
        <input
          v-model="refundPassword"
          type="password"
          autocomplete="current-password"
          placeholder="输入当前管理员登录密码"
        />
      </label>
      <label>两步验证码（已开启 2FA 时填写）
        <input v-model="refundCode" inputmode="numeric" maxlength="6" placeholder="6 位验证码，未开启可留空" />
      </label>
      <p class="error">{{ refundError }}</p>
      <div class="actions">
        <button
          type="button"
          class="danger"
          :disabled="refunding || refundPassword.trim().length === 0"
          @click="submitRefund"
        >{{ refunding ? '退款中…' : '确认退款' }}</button>
        <button type="button" class="ghost" :disabled="refunding" @click="closeRefund">取消</button>
      </div>
      <p class="muted small">
        退款会撤销该订单对应的套餐权益；微信支付退款到账时间以微信支付为准。此操作会记录到管理审计日志。
      </p>
    </div>
  </div>
</template>
