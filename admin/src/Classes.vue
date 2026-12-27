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

type CapacityCodeRow = {
  id: string
  code: string
  groupId: string
  members: number
  status: string
  createdAt: string
  redeemedAt: string | null
}

type AdminCapacityCodeRow = CapacityCodeRow & {
  groupName: string
  ownerUsername: string
  createdBy: string
  createdByName: string
  redeemedBy: string | null
  redeemedByName: string | null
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
  capacityCodes: CapacityCodeRow[]
  vipCodeOrders: VipCodeOrderRow[]
  createdAt: string
}

type CapacityTier = { members: number; priceCents: number }

const query = ref('')
const groups = ref<GroupRow[]>([])
const detail = ref<GroupDetail | null>(null)
const capacity = ref(0)
const vipMonthQuota = ref(0)
const vipYearQuota = ref(0)
const error = ref('')
const capacityError = ref('')
const notice = ref('')
const busy = ref(false)

const capacityTiers = ref<CapacityTier[]>([])
const capacityCodes = ref<AdminCapacityCodeRow[]>([])
const newGroupId = ref('')
const newMembers = ref(0)
const generatedCode = ref('')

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
  if (status === 'redeemed') return '已使用'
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

function failCapacity(err: unknown) {
  if (err instanceof AdminAuthError) {
    emit('logout')
    return
  }
  capacityError.value = err instanceof Error ? err.message : '请求失败'
}

async function loadCapacityTiers() {
  try {
    const data = await api<{ classCapacityPrices: CapacityTier[] }>('/api/admin/settings')
    capacityTiers.value = data.classCapacityPrices || []
    if (
      capacityTiers.value.length > 0 &&
      !capacityTiers.value.some(tier => tier.members === newMembers.value)
    ) {
      newMembers.value = capacityTiers.value[0].members
    }
  } catch (err) {
    failCapacity(err)
  }
}

async function loadCapacityCodes() {
  try {
    const data = await api<{ items: AdminCapacityCodeRow[] }>('/api/admin/class-capacity-codes')
    capacityCodes.value = data.items || []
  } catch (err) {
    failCapacity(err)
  }
}

async function generateCapacityCode() {
  capacityError.value = ''
  notice.value = ''
  generatedCode.value = ''
  if (!newGroupId.value) {
    capacityError.value = '请选择班级'
    return
  }
  const members = Number(newMembers.value)
  if (!Number.isInteger(members) || members <= 0) {
    capacityError.value = '请选择扩容档位'
    return
  }
  busy.value = true
  try {
    const data = await api<{ code: string; members: number; groupId: string }>(
      '/api/admin/class-capacity-codes',
      {
        method: 'POST',
        body: JSON.stringify({ groupId: newGroupId.value, members })
      }
    )
    generatedCode.value = data.code
    await loadCapacityCodes()
    if (detail.value?.group.id === newGroupId.value) await openGroup(newGroupId.value)
    await searchGroups()
  } catch (err) {
    failCapacity(err)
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
  generatedCode.value = ''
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
  void loadCapacityTiers()
  void loadCapacityCodes()
  void searchGroups()
})
</script>

<template>
  <section>
    <h2>班级扩容码</h2>
    <p class="muted">
      后台生成班级扩容码并绑定班级；人数只能从扩容套餐档位里选（50/100/200/500/1000）。
      群主在 App 的「班级扩容」页输入扩容码即可直接扩容，不需要购买。
    </p>
    <form @submit.prevent="generateCapacityCode">
      <label>选择班级
        <select v-model="newGroupId">
          <option value="">请选择班级</option>
          <option v-for="row in groups" :key="row.id" :value="row.id">
            {{ row.name }} · 群主 {{ row.ownerUsername }} · 成员 {{ row.memberCount }}/{{ row.capacity }}
          </option>
        </select>
      </label>
      <label>扩容档位
        <select v-model.number="newMembers">
          <option v-for="tier in capacityTiers" :key="tier.members" :value="tier.members">
            +{{ tier.members }} 人（对应套餐 {{ yuanText(tier.priceCents) }} 元）
          </option>
        </select>
      </label>
      <div class="actions">
        <button type="submit" :disabled="busy">生成扩容码</button>
      </div>
    </form>
    <p v-if="capacityError" class="error">{{ capacityError }}</p>
    <p v-if="generatedCode" class="muted">
      已生成扩容码：<strong>{{ generatedCode }}</strong>（发给所选班级的群主兑换）
    </p>
    <p v-if="notice" class="notice">{{ notice }}</p>

    <h2 style="margin-top: 1.2rem">扩容码记录</h2>
    <p v-if="!capacityCodes.length" class="muted">还没有生成扩容码</p>
    <div v-for="row in capacityCodes" :key="row.id" class="entry entry-4">
      <span>{{ row.code }} · +{{ row.members }} 人</span>
      <span>{{ codeStatus(row.status) }}</span>
      <span>{{ row.groupName }} · {{ row.ownerUsername }}</span>
      <span>
        生成 {{ row.createdByName }} {{ when(row.createdAt) }}
        <template v-if="row.redeemedAt"> · 兑换于 {{ when(row.redeemedAt) }}</template>
      </span>
    </div>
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
        {{ row.name }} · 群主 {{ row.ownerUsername }} · 成员 {{ row.memberCount }}/{{ row.capacity }} · 班级VIP激活码 月卡{{ row.vipMonthQuota }}/年卡{{ row.vipYearQuota }}
      </button>
    </div>
  </section>

  <section v-if="detail">
    <h2>{{ detail.group.name }}</h2>
    <p class="muted">
      群主 {{ detail.owner.username }}（{{ detail.owner.displayName }}）· 邀请码 {{ detail.group.inviteCode }} · 成员 {{ detail.group.memberCount }} 人
    </p>
    <label>成员容量 <input v-model.number="capacity" type="number" min="0" step="1" /></label>
    <label>月卡VIP激活码额度 <input v-model.number="vipMonthQuota" type="number" min="0" step="1" /></label>
    <label>年卡VIP激活码额度 <input v-model.number="vipYearQuota" type="number" min="0" step="1" /></label>
    <div class="actions">
      <button type="button" :disabled="busy" @click="saveQuota">保存容量与额度</button>
    </div>

    <h2 style="margin-top: 1.2rem">成员</h2>
    <p v-if="!detail.members.length" class="muted">还没有成员</p>
    <div v-for="member in detail.members" :key="member.id" class="entry entry-3">
      <span>{{ member.username }} · {{ member.displayName }}</span>
      <span>{{ member.vipActive ? 'VIP 至 ' + when(member.vipExpiresAt) : '未开通 VIP' }}</span>
      <span>加入 {{ when(member.joinedAt) }}</span>
    </div>

    <h2 style="margin-top: 1.2rem">激活码</h2>
    <p v-if="!detail.codes.length" class="muted">还没有激活码</p>
    <div v-for="code in detail.codes" :key="code.id" class="entry entry-3">
      <span>{{ code.code }} · {{ code.memberUsername }} · {{ code.days === 365 ? '年卡' : code.days === 30 ? '月卡' : code.days + ' 天' }}</span>
      <span>{{ codeStatus(code.status) }}</span>
      <span>{{ when(code.createdAt) }}</span>
    </div>

    <h2 style="margin-top: 1.2rem">班级VIP团购包购买记录</h2>
    <p v-if="!(detail.vipCodeOrders || []).length" class="muted">还没有团购包订单</p>
    <div v-for="order in detail.vipCodeOrders || []" :key="order.id" class="entry entry-3">
      <span>{{ order.type === 'year' ? '年卡' : '月卡' }} · {{ order.quantity }}人团购包 · {{ yuanText(order.amountCents) }} 元</span>
      <span>{{ orderStatusText(order.status) }}</span>
      <span>{{ when(order.paidAt || order.createdAt) }}</span>
    </div>

    <h2 style="margin-top: 1.2rem">扩容记录</h2>
    <p v-if="!(detail.capacityOrders || []).length" class="muted">还没有扩容订单</p>
    <div v-for="order in detail.capacityOrders || []" :key="order.id" class="entry entry-3">
      <span>+{{ order.members }} 人 · 购买 · {{ yuanText(order.amountCents) }} 元</span>
      <span>{{ orderStatusText(order.status) }}</span>
      <span>{{ when(order.paidAt || order.createdAt) }}</span>
    </div>

    <h2 style="margin-top: 1.2rem">扩容码记录</h2>
    <p v-if="!(detail.capacityCodes || []).length" class="muted">这个班级还没有扩容码</p>
    <div v-for="row in detail.capacityCodes || []" :key="row.id" class="entry entry-3">
      <span>{{ row.code }} · +{{ row.members }} 人</span>
      <span>{{ codeStatus(row.status) }}</span>
      <span>{{ when(row.redeemedAt || row.createdAt) }}</span>
    </div>
  </section>
</template>
