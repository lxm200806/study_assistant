<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { AdminAuthError, api } from './api'

const emit = defineEmits<{ logout: [] }>()

type GroupRow = {
  id: string
  name: string
  inviteCode: string
  capacity: number
  vipMonthQuota: number
  vipYearQuota: number
  memberCount: number
  ownerId: string
  ownerUsername: string
  ownerDisplayName: string
  ownerEnabled: boolean
  createdAt: string
}

type MemberRow = {
  id: string
  accountId: string
  username: string
  displayName: string
  joinedAt: string
  vipActive: boolean
  vipExpiresAt: string | null
}

type CodeRow = {
  id: string
  code: string
  memberId: string
  memberUsername: string
  days: number
  status: string
  createdAt: string
  redeemedAt: string | null
}

type CapacityOrderRow = {
  id: string
  planCode: string
  members: number
  amountCents: number
  status: string
  createdAt: string
  paidAt: string | null
}

type VipCodeOrderRow = {
  id: string
  planCode: string
  type: 'month' | 'year'
  quantity: number
  amountCents: number
  status: string
  createdAt: string
  paidAt: string | null
}

type GroupDetail = {
  group: {
    id: string
    name: string
    inviteCode: string
    capacity: number
    vipMonthQuota: number
    vipYearQuota: number
    memberCount: number
  }
  owner: { id: string; username: string; displayName: string; classOwnerEnabled: boolean }
  members: MemberRow[]
  codes: CodeRow[]
  capacityOrders: CapacityOrderRow[]
  vipCodeOrders: VipCodeOrderRow[]
  createdAt: string
}

type PriceRow = { members: number; yuan: number }

const dailyZhidou = ref(200)
const defaultCapacity = ref(10)
const priceRows = ref<PriceRow[]>([])
const vipMonthYuan = ref(9.9)
const vipYearYuan = ref(99)
const query = ref('')
const groups = ref<GroupRow[]>([])
const detail = ref<GroupDetail | null>(null)
const capacity = ref(0)
const vipMonthQuota = ref(0)
const vipYearQuota = ref(0)
const error = ref('')
const notice = ref('')
const busy = ref(false)

function orderStatusText(status: string) {
  if (status === 'paid') return '已支付'
  if (status === 'pending') return '待支付'
  if (status === 'closed') return '已关闭'
  return status
}

function yuanText(cents: number) {
  const yuan = cents / 100
  return yuan === Math.round(yuan) ? String(yuan) : yuan.toFixed(2)
}

function when(value: string | null) {
  if (!value) return ''
  return new Date(value).toLocaleString()
}

function codeStatus(status: string) {
  if (status === 'redeemed') return '已兑换'
  if (status === 'revoked') return '已作废'
  return '未使用'
}

function fail(err: unknown) {
  if (err instanceof AdminAuthError) {
    emit('logout')
    return
  }
  error.value = err instanceof Error ? err.message : '请求失败'
}

type SettingsResponse = {
  classDailyZhidou: number
  classDefaultCapacity: number
  classCapacityPrices: Array<{ members: number; priceCents: number }>
  classVipCodePrices: { month: number; year: number }
}

async function loadSettings() {
  error.value = ''
  try {
    const data = await api<SettingsResponse>('/api/admin/settings')
    dailyZhidou.value = data.classDailyZhidou
    defaultCapacity.value = data.classDefaultCapacity
    priceRows.value = (data.classCapacityPrices || []).map(item => ({
      members: item.members,
      yuan: item.priceCents / 100
    }))
    vipMonthYuan.value = data.classVipCodePrices.month / 100
    vipYearYuan.value = data.classVipCodePrices.year / 100
  } catch (err) {
    fail(err)
  }
}

async function saveSettings() {
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    const data = await api<SettingsResponse>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({
        classDailyZhidou: Number(dailyZhidou.value),
        classDefaultCapacity: Number(defaultCapacity.value),
        classCapacityPrices: priceRows.value.map(row => ({
          members: Number(row.members),
          priceCents: Math.round(Number(row.yuan) * 100)
        })),
        classVipCodePrices: {
          month: Math.round(Number(vipMonthYuan.value) * 100),
          year: Math.round(Number(vipYearYuan.value) * 100)
        }
      })
    })
    dailyZhidou.value = data.classDailyZhidou
    defaultCapacity.value = data.classDefaultCapacity
    priceRows.value = (data.classCapacityPrices || []).map(item => ({
      members: item.members,
      yuan: item.priceCents / 100
    }))
    vipMonthYuan.value = data.classVipCodePrices.month / 100
    vipYearYuan.value = data.classVipCodePrices.year / 100
    notice.value = `已保存：每日额外 +${data.classDailyZhidou} 知豆，默认容量 ${data.classDefaultCapacity} 人`
  } catch (err) {
    fail(err)
  } finally {
    busy.value = false
  }
}

async function searchGroups() {
  error.value = ''
  try {
    const data = await api<{ items: GroupRow[] }>(
      `/api/admin/classes?q=${encodeURIComponent(query.value.trim())}`
    )
    groups.value = data.items || []
  } catch (err) {
    fail(err)
  }
}

async function openGroup(id: string) {
  error.value = ''
  try {
    const data = await api<GroupDetail>(`/api/admin/classes/${id}`)
    detail.value = data
    capacity.value = data.group.capacity
    vipMonthQuota.value = data.group.vipMonthQuota
    vipYearQuota.value = data.group.vipYearQuota
  } catch (err) {
    fail(err)
  }
}

async function saveQuota() {
  if (!detail.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    await api(`/api/admin/classes/${detail.value.group.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        capacity: Number(capacity.value),
        vipMonthQuota: Number(vipMonthQuota.value),
        vipYearQuota: Number(vipYearQuota.value)
      })
    })
    notice.value = '容量与激活码额度已保存'
    const id = detail.value.group.id
    await openGroup(id)
    await searchGroups()
  } catch (err) {
    fail(err)
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  loadSettings()
  searchGroups()
})
</script>

<template>
  <section>
    <h2>班级每日知豆</h2>
    <label>额外知豆（非会员班级成员每天在 50 基础上额外获得）
      <input v-model.number="dailyZhidou" type="number" min="0" step="1" />
    </label>
    <label>新建班级默认容量（人）
      <input v-model.number="defaultCapacity" type="number" min="0" step="1" />
    </label>
    <h2 style="margin-top: 1rem">扩容价格（元，购买后立即增加对应名额）</h2>
    <div v-for="row in priceRows" :key="row.members" class="row">
      <span>+{{ row.members }} 人</span>
      <input v-model.number="row.yuan" type="number" min="0.01" step="0.01" />
    </div>
    <h2 style="margin-top: 1rem">班级 VIP 激活码单价（元）</h2>
    <div class="row">
      <span>月卡（30 天）</span>
      <input v-model.number="vipMonthYuan" type="number" min="0.01" step="0.01" />
    </div>
    <div class="row">
      <span>年卡（365 天）</span>
      <input v-model.number="vipYearYuan" type="number" min="0.01" step="0.01" />
    </div>
    <div class="actions">
      <button type="button" :disabled="busy" @click="saveSettings">保存配置</button>
    </div>
    <p v-if="notice" class="muted">{{ notice }}</p>
  </section>

  <section>
    <h2>班级群</h2>
    <form @submit.prevent="searchGroups">
      <label>群主账号 / 班级名称 / 邀请码
        <input v-model="query" placeholder="留空显示最近 50 个班级" />
      </label>
      <div class="actions"><button type="submit">搜索</button></div>
    </form>
    <p class="error">{{ error }}</p>
    <div class="list" style="margin-top: 0.8rem">
      <button
        v-for="row in groups"
        :key="row.id"
        type="button"
        :class="{ picked: detail?.group.id === row.id }"
        @click="openGroup(row.id)"
      >
        {{ row.name }} · 群主 {{ row.ownerUsername }} · 成员 {{ row.memberCount }}/{{ row.capacity }} · 激活码 月卡{{ row.vipMonthQuota }}/年卡{{ row.vipYearQuota }}
      </button>
    </div>
  </section>

  <section v-if="detail">
    <h2>{{ detail.group.name }}</h2>
    <p class="muted">
      群主 {{ detail.owner.username }}（{{ detail.owner.displayName }}）· 邀请码 {{ detail.group.inviteCode }} · 成员 {{ detail.group.memberCount }} 人
    </p>
    <label>成员容量 <input v-model.number="capacity" type="number" min="0" step="1" /></label>
    <label>月卡激活码额度 <input v-model.number="vipMonthQuota" type="number" min="0" step="1" /></label>
    <label>年卡激活码额度 <input v-model.number="vipYearQuota" type="number" min="0" step="1" /></label>
    <div class="actions">
      <button type="button" :disabled="busy" @click="saveQuota">保存容量与额度</button>
    </div>

    <h2 style="margin-top: 1.2rem">成员</h2>
    <p v-if="!detail.members.length" class="muted">还没有成员</p>
    <div v-for="member in detail.members" :key="member.id" class="entry">
      <span>{{ member.username }} · {{ member.displayName }}</span>
      <span>{{ member.vipActive ? 'VIP 至 ' + when(member.vipExpiresAt) : '未开通 VIP' }}</span>
      <span>加入 {{ when(member.joinedAt) }}</span>
    </div>

    <h2 style="margin-top: 1.2rem">激活码</h2>
    <p v-if="!detail.codes.length" class="muted">还没有激活码</p>
    <div v-for="code in detail.codes" :key="code.id" class="entry">
      <span>{{ code.code }} · {{ code.memberUsername }} · {{ code.days === 365 ? '年卡' : code.days === 30 ? '月卡' : code.days + ' 天' }}</span>
      <span>{{ codeStatus(code.status) }}</span>
      <span>{{ when(code.createdAt) }}</span>
    </div>

    <h2 style="margin-top: 1.2rem">激活码购买记录</h2>
    <p v-if="!(detail.vipCodeOrders || []).length" class="muted">还没有激活码订单</p>
    <div v-for="order in detail.vipCodeOrders || []" :key="order.id" class="entry">
      <span>{{ order.type === 'year' ? '年卡' : '月卡' }} ×{{ order.quantity }} · {{ yuanText(order.amountCents) }} 元</span>
      <span>{{ orderStatusText(order.status) }}</span>
      <span>{{ when(order.paidAt || order.createdAt) }}</span>
    </div>

    <h2 style="margin-top: 1.2rem">扩容记录</h2>
    <p v-if="!(detail.capacityOrders || []).length" class="muted">还没有扩容订单</p>
    <div v-for="order in detail.capacityOrders || []" :key="order.id" class="entry">
      <span>+{{ order.members }} 人 · {{ yuanText(order.amountCents) }} 元</span>
      <span>{{ orderStatusText(order.status) }}</span>
      <span>{{ when(order.paidAt || order.createdAt) }}</span>
    </div>
  </section>
</template>
