<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { AdminAuthError, api } from './api'

const emit = defineEmits<{ logout: [] }>()

type TrendPoint = {
  date: string
  newUsers: number
  paidOrders: number
  paidAmountCents: number
  refundedCents: number
  netCents: number
  payingUsers: number
  dau: number
}

type PlanRank = {
  planCode: string
  planName: string
  orderCount: number
  amountCents: number
  refundedCents: number
  netCents: number
}

type DashboardData = {
  generatedAt: string
  days: number
  range: { from: string; to: string }
  summary: {
    users: { total: number; newToday: number; newMonth: number; dauToday: number; wau: number }
    revenue: {
      todayPaidCents: number
      todayRefundedCents: number
      todayNetCents: number
      monthPaidCents: number
      monthRefundedCents: number
      monthNetCents: number
    }
    orders: { todayPaidCount: number; monthPaidCount: number }
    paying: {
      totalPayingUsers: number
      monthPayingUsers: number
      todayPayingUsers: number
      repurchaseUsers: number
      conversionRate: number
      repurchaseRate: number
      monthRefundRate: number
    }
  }
  trend: TrendPoint[]
  planRanking: PlanRank[]
}

const days = ref(7)
const loading = ref(false)
const error = ref('')
const data = ref<DashboardData | null>(null)

const maxTrendNet = computed(() => {
  const rows = data.value?.trend || []
  return Math.max(1, ...rows.map(row => Math.abs(row.netCents)))
})

const maxPlanNet = computed(() => {
  const rows = data.value?.planRanking || []
  return Math.max(1, ...rows.map(row => row.netCents))
})

function yuan(cents: number) {
  return `¥${(Number(cents || 0) / 100).toFixed(2)}`
}

function when(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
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
    data.value = await api<DashboardData>(`/api/admin/dashboard?days=${days.value}`)
  } catch (err) {
    fail(err)
  } finally {
    loading.value = false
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
        <h2>经营看板</h2>
        <p v-if="data" class="muted">
          统计区间 {{ data.range.from }} 至 {{ data.range.to }} · 更新于 {{ when(data.generatedAt) }}
        </p>
      </div>
      <div class="actions">
        <select v-model.number="days" style="width: 9rem" @change="load">
          <option :value="7">近 7 天</option>
          <option :value="30">近 30 天</option>
          <option :value="90">近 90 天</option>
        </select>
        <button type="button" class="ghost" :disabled="loading" @click="load">
          {{ loading ? '加载中…' : '刷新' }}
        </button>
      </div>
    </div>
    <p class="error">{{ error }}</p>

    <template v-if="data">
      <h3>用户</h3>
      <div class="kpi-grid">
        <div class="kpi-card"><span>用户总数</span><strong>{{ data.summary.users.total }}</strong></div>
        <div class="kpi-card accent"><span>今日新增</span><strong>{{ data.summary.users.newToday }}</strong></div>
        <div class="kpi-card"><span>本月新增</span><strong>{{ data.summary.users.newMonth }}</strong></div>
        <div class="kpi-card ok"><span>今日活跃（DAU）</span><strong>{{ data.summary.users.dauToday }}</strong></div>
        <div class="kpi-card"><span>近 7 日活跃（WAU）</span><strong>{{ data.summary.users.wau }}</strong></div>
        <div class="kpi-card">
          <span>付费转化率</span><strong>{{ data.summary.paying.conversionRate }}%</strong>
          <small>累计付费 / 总用户</small>
        </div>
        <div class="kpi-card"><span>复购率</span><strong>{{ data.summary.paying.repurchaseRate }}%</strong><small>复购用户 {{ data.summary.paying.repurchaseUsers }}</small></div>
        <div class="kpi-card"><span>累计付费用户</span><strong>{{ data.summary.paying.totalPayingUsers }}</strong></div>
      </div>

      <h3>收入</h3>
      <div class="kpi-grid">
        <div class="kpi-card ok"><span>今日实付</span><strong>{{ yuan(data.summary.revenue.todayPaidCents) }}</strong></div>
        <div class="kpi-card danger"><span>今日退款</span><strong>{{ yuan(data.summary.revenue.todayRefundedCents) }}</strong></div>
        <div class="kpi-card accent"><span>今日净收入</span><strong>{{ yuan(data.summary.revenue.todayNetCents) }}</strong></div>
        <div class="kpi-card"><span>今日付费订单</span><strong>{{ data.summary.orders.todayPaidCount }}</strong></div>
        <div class="kpi-card ok"><span>本月实付</span><strong>{{ yuan(data.summary.revenue.monthPaidCents) }}</strong></div>
        <div class="kpi-card danger"><span>本月退款</span><strong>{{ yuan(data.summary.revenue.monthRefundedCents) }}</strong></div>
        <div class="kpi-card accent"><span>本月净收入</span><strong>{{ yuan(data.summary.revenue.monthNetCents) }}</strong></div>
        <div class="kpi-card">
          <span>本月付费用户</span><strong>{{ data.summary.paying.monthPayingUsers }}</strong>
          <small>付费订单 {{ data.summary.orders.monthPaidCount }} 笔 · 退款率 {{ data.summary.paying.monthRefundRate }}%</small>
        </div>
      </div>

      <h3>近期趋势（{{ data.days }} 天）</h3>
      <div class="table-wrap">
        <table class="data-table compact">
          <thead>
            <tr>
              <th>日期</th>
              <th>新增用户</th>
              <th>活跃用户</th>
              <th>付费订单</th>
              <th>付费人数</th>
              <th>实付金额</th>
              <th>退款</th>
              <th>净收入</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in [...data.trend].reverse()" :key="row.date">
              <td>{{ row.date }}</td>
              <td>{{ row.newUsers }}</td>
              <td>{{ row.dau }}</td>
              <td>{{ row.paidOrders }}</td>
              <td>{{ row.payingUsers }}</td>
              <td>{{ yuan(row.paidAmountCents) }}</td>
              <td>{{ yuan(row.refundedCents) }}</td>
              <td>
                <span>{{ yuan(row.netCents) }}</span>
                <span class="bar-track">
                  <span
                    class="bar-fill"
                    :class="{ warn: row.netCents < 0 }"
                    :style="{ width: `${Math.min(100, (Math.abs(row.netCents) / maxTrendNet) * 100)}%` }"
                  ></span>
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h3>套餐销量排行（累计已支付订单）</h3>
      <p v-if="!data.planRanking.length" class="muted">暂无已支付订单</p>
      <div v-else class="table-wrap">
        <table class="data-table compact">
          <thead>
            <tr>
              <th>套餐</th>
              <th>订单数</th>
              <th>实付金额</th>
              <th>已退款</th>
              <th>净收入</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in data.planRanking" :key="row.planCode">
              <td>
                <strong>{{ row.planName }}</strong>
                <span class="muted small">{{ row.planCode }}</span>
              </td>
              <td>{{ row.orderCount }}</td>
              <td>{{ yuan(row.amountCents) }}</td>
              <td>{{ yuan(row.refundedCents) }}</td>
              <td>{{ yuan(row.netCents) }}</td>
              <td style="min-width: 6rem">
                <span class="bar-track">
                  <span
                    class="bar-fill"
                    :style="{ width: `${Math.min(100, (Math.max(0, row.netCents) / maxPlanNet) * 100)}%` }"
                  ></span>
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
    <p v-else-if="loading" class="muted">加载中…</p>
  </section>
</template>
