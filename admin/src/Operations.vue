<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { AdminAuthError, api } from './api'
import { canManageOperations, normalizeRole, type AdminRole } from './roles'

const props = defineProps<{ role?: AdminRole }>()
const emit = defineEmits<{ logout: [] }>()

type Tab = 'subs' | 'entitlements' | 'plans'

type PermissionCatalogItem = {
  key: string
  name: string
  subject: string
  groupKey: string
  kind: string
  description: string
  unit?: string | null
}

type SubscriptionRow = {
  id: string
  accountId: string
  user: {
    id: string
    username: string
    displayName: string | null
    nickname: string
    phone: string | null
    isGuest: boolean
  }
  planCode: string
  planName: string
  subject: string
  kind: string
  status: string
  source: string
  orderId: string | null
  startsAt: string
  endsAt: string
  autoRenew: boolean
  createdAt: string
}

type SubscriptionResponse = {
  total: number
  page: number
  limit: number
  items: SubscriptionRow[]
}

type EffectivePermission = {
  key: string
  kind: string
  unit: string | null
  limitValue: number | null
  period: string | null
  active: boolean
  expiresAt: string | null
  used: number
  remaining: number | null
  sources: string[]
}

type EntitlementsSnapshot = {
  accountId: string
  isAdmin: boolean
  permissions: Record<string, EffectivePermission>
  subscriptions: Array<{
    id: string
    planCode: string
    planName: string
    subject: string
    kind: string
    endsAt: string | null
    autoRenew: boolean
  }>
  credits: { balance: number }
  legacyPlan: { plan: string; expiresAt: string | null }
}

type PlanRow = {
  code: string
  name: string
  subject: string
  kind: string
  description: string
  days: number
  priceCents: number
  creditAmount: number
  active: boolean
  sortOrder: number
  permissions: Array<{ permissionKey: string; limitValue: number | null; period: string | null }>
}

type PlanEdit = PlanRow & { priceYuan: number }

const activeTab = ref<Tab>('subs')
const role = computed(() => normalizeRole(props.role))
const canManage = computed(() => canManageOperations(role.value))
const error = ref('')
const notice = ref('')

// 订阅列表
const subQuery = ref('')
const subStatus = ref('active')
const subExpiring = ref('')
const subPage = ref(1)
const subTotal = ref(0)
const subItems = ref<SubscriptionRow[]>([])
const subLoading = ref(false)

// 权限目录 + 权益操作
const catalog = ref<PermissionCatalogItem[]>([])
const catalogMap = computed(() => new Map(catalog.value.map(item => [item.key, item])))
const lookupInput = ref('')
const lookupLoading = ref(false)
const snapshot = ref<EntitlementsSnapshot | null>(null)
const lookedUpAccount = ref('')
const grantFilter = ref('')
const grantKeys = ref<string[]>([])
const grantEndsAt = ref('')
const grantLimit = ref('')
const grantPeriod = ref('')
const grantBusy = ref(false)
const revokeKey = ref('')
const revokeSourceType = ref('')
const revokeBusy = ref(false)
const creditAmount = ref(100)
const creditReason = ref('')
const creditBusy = ref(false)
const zhidouAmount = ref(10)
const zhidouReason = ref<'gift' | 'consume' | 'deduct'>('gift')
const zhidouNote = ref('')
const zhidouBusy = ref(false)

// 套餐
const plans = ref<PlanEdit[]>([])
const plansLoaded = ref(false)
const plansLoading = ref(false)
const savingPlanCode = ref('')

const filteredCatalog = computed(() => {
  const q = grantFilter.value.trim().toLowerCase()
  if (!q) return catalog.value
  return catalog.value.filter(
    item =>
      item.key.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q) ||
      item.subject.toLowerCase().includes(q)
  )
})

const snapshotPermissions = computed(() => {
  const perms = snapshot.value?.permissions || {}
  return Object.values(perms).sort((a, b) => (a.active === b.active ? a.key.localeCompare(b.key) : a.active ? -1 : 1))
})

const subTotalPages = computed(() => Math.max(1, Math.ceil(subTotal.value / 20)))

function subStatusLabel(status: string) {
  if (status === 'active') return '生效中'
  if (status === 'expired') return '已过期'
  if (status === 'canceled') return '已取消'
  return status
}

function subStatusClass(status: string) {
  if (status === 'active') return 'ok'
  if (status === 'expired') return 'warn'
  return ''
}

function when(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

function yuan(cents: number) {
  return `¥${(Number(cents || 0) / 100).toFixed(2)}`
}

function fail(err: unknown) {
  if (err instanceof AdminAuthError) {
    emit('logout')
    return
  }
  error.value = err instanceof Error ? err.message : '请求失败'
}

async function loadSubscriptions(resetPage = false) {
  if (resetPage) subPage.value = 1
  subLoading.value = true
  error.value = ''
  try {
    const params = new URLSearchParams()
    if (subQuery.value.trim()) params.set('q', subQuery.value.trim())
    params.set('status', subStatus.value)
    if (subExpiring.value.trim()) params.set('expiringDays', subExpiring.value.trim())
    params.set('page', String(subPage.value))
    params.set('limit', '20')
    const data = await api<SubscriptionResponse>(`/api/admin/operations/subscriptions?${params.toString()}`)
    subItems.value = data.items || []
    subTotal.value = data.total || 0
  } catch (err) {
    fail(err)
  } finally {
    subLoading.value = false
  }
}

function goSubPage(next: number) {
  if (next < 1 || next > subTotalPages.value) return
  subPage.value = next
  void loadSubscriptions(false)
}

async function loadCatalog() {
  if (catalog.value.length) return
  try {
    catalog.value = await api<PermissionCatalogItem[]>('/api/admin/operations/permissions')
  } catch (err) {
    fail(err)
  }
}

async function lookupEntitlements(accountInput?: string) {
  const raw = (accountInput ?? lookupInput.value).trim()
  if (!raw) {
    error.value = '请输入账号 ID 或用户名'
    return
  }
  lookupLoading.value = true
  error.value = ''
  notice.value = ''
  try {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)
    const params = new URLSearchParams()
    if (isUuid) params.set('accountId', raw)
    else params.set('username', raw)
    const data = await api<EntitlementsSnapshot>(`/api/admin/entitlements?${params.toString()}`)
    snapshot.value = data
    lookedUpAccount.value = data.accountId
    lookupInput.value = raw
    revokeKey.value = ''
  } catch (err) {
    fail(err)
  } finally {
    lookupLoading.value = false
  }
}

async function grantPermissions() {
  if (!snapshot.value || grantBusy.value) return
  if (!grantKeys.value.length) {
    error.value = '请至少选择一个权限'
    return
  }
  let endsAt: string | undefined
  if (grantEndsAt.value) {
    const date = new Date(grantEndsAt.value)
    if (Number.isNaN(date.getTime())) {
      error.value = '到期时间格式不正确'
      return
    }
    endsAt = date.toISOString()
  }
  let limitValue: number | undefined
  if (String(grantLimit.value).trim().length > 0) {
    const parsed = Math.trunc(Number(grantLimit.value))
    if (!Number.isFinite(parsed) || parsed < 0) {
      error.value = '数量额度必须是非负整数'
      return
    }
    limitValue = parsed
  }
  grantBusy.value = true
  error.value = ''
  notice.value = ''
  try {
    const payload: Record<string, unknown> = {
      accountId: snapshot.value.accountId,
      permissionKeys: grantKeys.value
    }
    if (endsAt) payload.endsAt = endsAt
    if (limitValue !== undefined) payload.limitValue = limitValue
    if (grantPeriod.value) payload.period = grantPeriod.value
    snapshot.value = await api<EntitlementsSnapshot>('/api/admin/entitlements/grant', {
      method: 'POST',
      body: JSON.stringify(payload)
    })
    grantKeys.value = []
    notice.value = '权益已发放'
  } catch (err) {
    fail(err)
  } finally {
    grantBusy.value = false
  }
}

async function revokePermission() {
  if (!snapshot.value || revokeBusy.value) return
  if (!revokeKey.value) {
    error.value = '请选择要撤销的权限'
    return
  }
  revokeBusy.value = true
  error.value = ''
  notice.value = ''
  try {
    const payload: Record<string, unknown> = {
      accountId: snapshot.value.accountId,
      permissionKey: revokeKey.value
    }
    if (revokeSourceType.value.trim()) payload.sourceType = revokeSourceType.value.trim()
    await api('/api/admin/entitlements/revoke', {
      method: 'POST',
      body: JSON.stringify(payload)
    })
    snapshot.value = await api<EntitlementsSnapshot>(
      `/api/admin/entitlements?accountId=${encodeURIComponent(snapshot.value.accountId)}`
    )
    revokeKey.value = ''
    notice.value = '权益已撤销'
  } catch (err) {
    fail(err)
  } finally {
    revokeBusy.value = false
  }
}

async function grantCredits() {
  if (!snapshot.value || creditBusy.value) return
  const amount = Math.trunc(Number(creditAmount.value))
  if (!Number.isFinite(amount) || amount <= 0) {
    error.value = 'AI 点数必须是正整数'
    return
  }
  creditBusy.value = true
  error.value = ''
  notice.value = ''
  try {
    await api('/api/admin/credits/grant', {
      method: 'POST',
      body: JSON.stringify({
        accountId: snapshot.value.accountId,
        amount,
        reason: creditReason.value.trim() || undefined
      })
    })
    snapshot.value = await api<EntitlementsSnapshot>(
      `/api/admin/entitlements?accountId=${encodeURIComponent(snapshot.value.accountId)}`
    )
    creditReason.value = ''
    notice.value = `已发放 ${amount} AI 点数`
  } catch (err) {
    fail(err)
  } finally {
    creditBusy.value = false
  }
}

async function adjustZhidou() {
  if (!snapshot.value || zhidouBusy.value) return
  const amount = Math.trunc(Number(zhidouAmount.value))
  if (!Number.isFinite(amount) || amount <= 0) {
    error.value = '知豆数量必须是正整数'
    return
  }
  zhidouBusy.value = true
  error.value = ''
  notice.value = ''
  try {
    const data = await api<{ balance: number }>(
      `/api/admin/users/${encodeURIComponent(snapshot.value.accountId)}/zhidou`,
      {
        method: 'POST',
        body: JSON.stringify({
          amount,
          reason: zhidouReason.value,
          note: zhidouNote.value.trim()
        })
      }
    )
    zhidouNote.value = ''
    notice.value = `知豆已调整，当前余额 ${data.balance}`
  } catch (err) {
    fail(err)
  } finally {
    zhidouBusy.value = false
  }
}

async function loadPlans() {
  plansLoading.value = true
  error.value = ''
  try {
    const rows = await api<PlanRow[]>('/api/admin/plans')
    plans.value = (rows || []).map(row => ({ ...row, priceYuan: Number((row.priceCents / 100).toFixed(2)) }))
    plansLoaded.value = true
  } catch (err) {
    fail(err)
  } finally {
    plansLoading.value = false
  }
}

async function savePlan(plan: PlanEdit) {
  if (savingPlanCode.value) return
  savingPlanCode.value = plan.code
  error.value = ''
  notice.value = ''
  try {
    const priceCents = Math.round(Number(plan.priceYuan) * 100)
    if (!Number.isFinite(priceCents) || priceCents < 0) {
      error.value = '价格不能为负数'
      return
    }
    const updated = await api<PlanRow>(`/api/admin/plans/${encodeURIComponent(plan.code)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: plan.name,
        description: plan.description,
        days: Number(plan.days),
        priceCents,
        creditAmount: Number(plan.creditAmount),
        active: plan.active,
        sortOrder: Number(plan.sortOrder)
      })
    })
    Object.assign(plan, { ...updated, priceYuan: Number((updated.priceCents / 100).toFixed(2)) })
    notice.value = `套餐 ${plan.code} 已保存`
  } catch (err) {
    fail(err)
  } finally {
    savingPlanCode.value = ''
  }
}

async function switchTab(tab: Tab) {
  activeTab.value = tab
  error.value = ''
  notice.value = ''
  if (tab === 'subs' && !subItems.value.length) void loadSubscriptions(true)
  if (tab === 'entitlements') void loadCatalog()
  if (tab === 'plans' && !plansLoaded.value) void loadPlans()
}

onMounted(() => {
  void loadSubscriptions(true)
  void loadCatalog()
})
</script>

<template>
  <section>
    <div class="section-head">
      <h2>权益与套餐运营</h2>
      <div class="tab-row" style="margin-bottom: 0">
        <button type="button" :class="{ ghost: activeTab !== 'subs' }" @click="switchTab('subs')">订阅 / 到期列表</button>
        <button type="button" :class="{ ghost: activeTab !== 'entitlements' }" @click="switchTab('entitlements')">账号权益</button>
        <button type="button" :class="{ ghost: activeTab !== 'plans' }" @click="switchTab('plans')">套餐管理</button>
      </div>
    </div>
    <div v-if="error || notice" class="ops-toast" :class="{ isError: Boolean(error) }">{{ error || notice }}</div>
    <p v-if="!canManage" class="muted small">当前角色仅可查看；权益发放 / 撤销 / 套餐修改需要超级管理员或运营角色。</p>

    <template v-if="activeTab === 'subs'">
      <form class="filters" @submit.prevent="loadSubscriptions(true)">
        <label>搜索用户 <input v-model="subQuery" placeholder="昵称 / 账号 / 手机号 / 微信昵称" /></label>
        <label>状态
          <select v-model="subStatus" @change="loadSubscriptions(true)">
            <option value="active">生效中</option>
            <option value="expired">已过期</option>
            <option value="canceled">已取消</option>
            <option value="all">全部</option>
          </select>
        </label>
        <label>即将到期（天） <input v-model="subExpiring" type="number" min="1" max="365" placeholder="例如 7" /></label>
        <div class="actions">
          <button type="submit" :disabled="subLoading">{{ subLoading ? '加载中…' : '查询' }}</button>
        </div>
      </form>
      <p class="muted small">生效中状态默认按到期时间从近到远排序；填写「即将到期」天数可只看该时间段内到期的订阅。</p>

      <div v-if="subItems.length" class="table-wrap">
        <table class="data-table compact">
          <thead>
            <tr>
              <th>用户</th>
              <th>套餐</th>
              <th>状态</th>
              <th>来源</th>
              <th>开始时间</th>
              <th>到期时间</th>
              <th>关联订单</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in subItems" :key="row.id">
              <td>
                <strong>{{ row.user.nickname }}</strong>
                <span class="muted small">
                  {{ row.user.username }}
                  <span v-if="row.user.isGuest" class="tag warn">未绑定手机号</span>
                  <template v-if="row.user.phone"> · {{ row.user.phone }}</template>
                </span>
              </td>
              <td>
                <span>{{ row.planName }}</span>
                <span class="muted small"><code>{{ row.planCode }}</code> · {{ row.subject }} / {{ row.kind }}</span>
              </td>
              <td><span class="tag" :class="subStatusClass(row.status)">{{ subStatusLabel(row.status) }}</span></td>
              <td>{{ row.source }}</td>
              <td>{{ when(row.startsAt) }}</td>
              <td>{{ when(row.endsAt) }}</td>
              <td><code>{{ row.orderId || '—' }}</code></td>
              <td>
                <button type="button" class="ghost" @click="lookupInput = row.accountId; switchTab('entitlements'); lookupEntitlements(row.accountId)">
                  查看权益
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else-if="!subLoading" class="muted">没有找到订阅记录</p>

      <div class="pager">
        <button class="ghost" type="button" :disabled="subPage <= 1 || subLoading" @click="goSubPage(subPage - 1)">上一页</button>
        <span class="muted">第 {{ subPage }} / {{ subTotalPages }} 页 · 共 {{ subTotal }} 条</span>
        <button class="ghost" type="button" :disabled="subPage >= subTotalPages || subLoading" @click="goSubPage(subPage + 1)">下一页</button>
      </div>
    </template>

    <template v-else-if="activeTab === 'entitlements'">
      <form class="filters" @submit.prevent="lookupEntitlements()">
        <label>账号 ID 或用户名
          <input v-model="lookupInput" placeholder="输入用户 UUID 或用户名" />
        </label>
        <div class="actions">
          <button type="submit" :disabled="lookupLoading">{{ lookupLoading ? '查询中…' : '查询权益' }}</button>
        </div>
      </form>

      <template v-if="snapshot">
        <div class="summary-bar">
          <span>账号 <code>{{ snapshot.accountId }}</code></span>
          <span>旧套餐字段 <strong>{{ snapshot.legacyPlan.plan }}</strong></span>
          <span>AI 点数余额 <strong>{{ snapshot.credits.balance }}</strong></span>
          <span>有效订阅 <strong>{{ snapshot.subscriptions.length }}</strong></span>
          <span v-if="snapshot.isAdmin" class="tag">管理员（拥有全部权限）</span>
        </div>

        <h3>有效订阅</h3>
        <p v-if="!snapshot.subscriptions.length" class="muted">没有生效中的订阅</p>
        <div v-else class="sub-list">
          <div v-for="sub in snapshot.subscriptions" :key="sub.id" class="sub-item">
            <span><strong>{{ sub.planName }}</strong> <code>{{ sub.planCode }}</code></span>
            <span class="muted">到期 {{ when(sub.endsAt) }} · {{ sub.subject }} / {{ sub.kind }}</span>
          </div>
        </div>

        <h3>生效权限（{{ snapshotPermissions.filter(p => p.active).length }} / {{ snapshotPermissions.length }}）</h3>
        <div class="table-wrap">
          <table class="data-table compact">
            <thead>
              <tr>
                <th>权限</th>
                <th>状态</th>
                <th>来源</th>
                <th>额度 / 已用 / 剩余</th>
                <th>到期时间</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="perm in snapshotPermissions" :key="perm.key">
                <td>
                  <strong>{{ catalogMap.get(perm.key)?.name || perm.key }}</strong>
                  <span class="muted small"><code>{{ perm.key }}</code></span>
                </td>
                <td>
                  <span class="tag" :class="perm.active ? 'ok' : ''">{{ perm.active ? '生效' : '未生效' }}</span>
                </td>
                <td>{{ perm.sources.join(' / ') || '—' }}</td>
                <td>
                  <template v-if="perm.limitValue != null || perm.used > 0">
                    {{ perm.limitValue ?? '不限' }} / {{ perm.used }} / {{ perm.remaining ?? '不限' }}
                    <span v-if="perm.period" class="muted small">{{ perm.period }}</span>
                  </template>
                  <template v-else>不限</template>
                </td>
                <td>{{ when(perm.expiresAt) }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <template v-if="canManage">
          <h3>发放权益</h3>
          <label>按名称 / key 筛选权限
            <input v-model="grantFilter" placeholder="例如 book / 语音 / ai.chat" />
          </label>
          <div class="checkbox-grid">
            <label v-for="item in filteredCatalog" :key="item.key">
              <input v-model="grantKeys" type="checkbox" :value="item.key" />
              <span>
                {{ item.name }}
                <span class="muted small"><code>{{ item.key }}</code></span>
              </span>
            </label>
          </div>
          <div class="split-2">
            <label>到期时间（留空表示永久）
              <input v-model="grantEndsAt" type="datetime-local" />
            </label>
            <label>数量额度（留空表示不限）
              <input v-model="grantLimit" type="number" min="0" step="1" placeholder="例如 100" />
            </label>
            <label>额度周期
              <select v-model="grantPeriod">
                <option value="">默认</option>
                <option value="day">每天</option>
                <option value="month">每月</option>
                <option value="period">订阅周期内</option>
                <option value="total">累计</option>
              </select>
            </label>
          </div>
          <div class="actions">
            <button type="button" :disabled="grantBusy || !grantKeys.length" @click="grantPermissions">
              {{ grantBusy ? '发放中…' : `发放所选权益（${grantKeys.length}）` }}
            </button>
            <button class="ghost" type="button" @click="grantKeys = []">清空选择</button>
          </div>

          <h3>撤销权益</h3>
          <div class="split-2">
            <label>权限
              <select v-model="revokeKey">
                <option value="">选择要撤销的权限</option>
                <option v-for="perm in snapshotPermissions" :key="perm.key" :value="perm.key">
                  {{ catalogMap.get(perm.key)?.name || perm.key }}（{{ perm.key }}）
                </option>
              </select>
            </label>
            <label>来源类型（留空表示全部来源）
              <input v-model="revokeSourceType" placeholder="admin / subscription / order ..." />
            </label>
          </div>
          <div class="actions">
            <button type="button" class="danger" :disabled="revokeBusy || !revokeKey" @click="revokePermission">
              {{ revokeBusy ? '撤销中…' : '撤销该权限' }}
            </button>
          </div>

          <h3>发放 AI 点数</h3>
          <div class="split-2">
            <label>数量 <input v-model.number="creditAmount" type="number" min="1" step="1" /></label>
            <label>原因 <input v-model="creditReason" maxlength="100" placeholder="例如：活动补偿" /></label>
          </div>
          <div class="actions">
            <button type="button" :disabled="creditBusy" @click="grantCredits">{{ creditBusy ? '发放中…' : '发放 AI 点数' }}</button>
          </div>

          <h3>调整知豆</h3>
          <div class="split-2">
            <label>原因
              <select v-model="zhidouReason">
                <option value="gift">活动赠送</option>
                <option value="consume">消耗</option>
                <option value="deduct">扣除</option>
              </select>
            </label>
            <label>数量 <input v-model.number="zhidouAmount" type="number" min="1" step="1" /></label>
            <label>备注 <input v-model="zhidouNote" maxlength="200" placeholder="例如：活动补偿" /></label>
          </div>
          <div class="actions">
            <button type="button" :disabled="zhidouBusy" @click="adjustZhidou">
              {{ zhidouBusy ? '调整中…' : '提交知豆调整' }}
            </button>
          </div>
        </template>
      </template>
      <p v-else class="muted">输入账号 ID 或用户名查询该账号的套餐、权益、额度和 AI 点数。</p>
    </template>

    <template v-else>
      <div class="actions" style="margin-top: 0">
        <button type="button" class="ghost" :disabled="plansLoading" @click="loadPlans">
          {{ plansLoading ? '加载中…' : '刷新套餐列表' }}
        </button>
      </div>
      <p v-if="!plans.length && !plansLoading" class="muted">暂无套餐</p>
      <template v-else>
        <div class="plan-row" style="font-weight: 600; color: #5c6b7a">
          <span>编码 / 学科</span>
          <span>名称 / 描述</span>
          <span>天数</span>
          <span>价格（元）</span>
          <span>赠点数</span>
          <span>排序</span>
          <span>状态 / 权限</span>
          <span></span>
        </div>
        <div v-for="plan in plans" :key="plan.code" class="plan-row">
          <div>
            <code>{{ plan.code }}</code>
            <span class="muted small">{{ plan.subject }} / {{ plan.kind }}</span>
          </div>
          <div>
            <input v-model="plan.name" :disabled="!canManage" maxlength="64" />
            <input v-model="plan.description" :disabled="!canManage" maxlength="500" placeholder="描述" style="margin-top: 0.25rem" />
          </div>
          <input v-model.number="plan.days" type="number" min="0" max="3650" :disabled="!canManage" />
          <input v-model.number="plan.priceYuan" type="number" min="0" step="0.01" :disabled="!canManage" />
          <input v-model.number="plan.creditAmount" type="number" min="0" :disabled="!canManage" />
          <input v-model.number="plan.sortOrder" type="number" :disabled="!canManage" />
          <div>
            <label class="inline-check">
              <input v-model="plan.active" type="checkbox" :disabled="!canManage" />
              <span>{{ plan.active ? '启用' : '停用' }}</span>
            </label>
            <span class="muted small">{{ plan.permissions.length }} 项权限</span>
          </div>
          <button
            v-if="canManage"
            type="button"
            :disabled="Boolean(savingPlanCode)"
            @click="savePlan(plan)"
          >{{ savingPlanCode === plan.code ? '保存中…' : '保存' }}</button>
        </div>
        <p class="muted small">套餐权限映射（PlanPermission）暂不支持在本页编辑；如套餐配置了权限，可在此处查看数量。修改会立即清空套餐缓存。</p>
      </template>
    </template>
  </section>
</template>

<style scoped>
.ops-toast {
  position: fixed;
  top: 1rem;
  right: 1rem;
  z-index: 60;
  max-width: min(28rem, calc(100vw - 2rem));
  padding: 0.55rem 0.8rem;
  border-radius: 10px;
  background: #e4f5ec;
  color: #0d7a45;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.18);
  font-size: 0.92rem;
}
.ops-toast.isError { background: #fde8e8; color: #b42318; }
</style>
