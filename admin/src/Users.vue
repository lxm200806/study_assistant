<script setup lang="ts">
import { ref } from 'vue'
import { AdminAuthError, api } from './api'

const emit = defineEmits<{ logout: [] }>()

type UserRow = {
  id: string
  username: string
  displayName: string | null
  zhidou: number
  plan: string
  isAdmin: boolean
  classOwnerEnabled: boolean
  classGroupQuota: number | null
}

type Entry = {
  id: string
  delta: number
  balanceAfter: number
  reason: string
  note: string
  word: string
  title: string
  createdAt: string
  actor: string
}

type UserDetail = UserRow & {
  classGroupQuotaEffective: number
  classGroupDefaultQuota: number
  classGroupCount: number
  entries: Entry[]
}

const reasons = [
  { code: 'gift', label: '活动赠送' },
  { code: 'consume', label: '消耗' },
  { code: 'deduct', label: '扣除' }
]

const query = ref('')
const results = ref<UserRow[]>([])
const user = ref<UserDetail | null>(null)
const displayName = ref('')
const classGroupQuotaInput = ref('')
const amount = ref(10)
const reason = ref('gift')
const note = ref('')
const error = ref('')
const busy = ref(false)

function reasonLabel(code: string) {
  if (code === 'daily') return '每日赠送'
  if (code === 'wrong') return '答错'
  return reasons.find(item => item.code === code)?.label || code
}

function when(value: string) {
  return new Date(value).toLocaleString()
}

function fail(err: unknown) {
  if (err instanceof AdminAuthError) {
    emit('logout')
    return
  }
  error.value = err instanceof Error ? err.message : '请求失败'
}

async function search() {
  error.value = ''
  try {
    results.value = await api<UserRow[]>(`/api/admin/users?q=${encodeURIComponent(query.value.trim())}`)
    if (!results.value.length) error.value = '没有找到用户'
  } catch (err) {
    fail(err)
  }
}

async function openUser(id: string) {
  error.value = ''
  try {
    user.value = await api<UserDetail>(`/api/admin/users/${id}`)
    displayName.value = user.value.displayName || user.value.username
    classGroupQuotaInput.value =
      user.value.classGroupQuota == null ? '' : String(user.value.classGroupQuota)
  } catch (err) {
    fail(err)
  }
}

async function saveClassGroupQuota() {
  if (!user.value) return
  const raw = String(classGroupQuotaInput.value ?? '').trim()
  let quota: number | null = null
  if (raw.length > 0) {
    const parsed = Math.trunc(Number(raw))
    if (!Number.isFinite(parsed) || parsed < 0) {
      error.value = '可创建班级数需为 0 或正整数（留空使用默认）'
      return
    }
    quota = parsed
  }
  busy.value = true
  error.value = ''
  try {
    await api(`/api/admin/users/${user.value.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ classGroupQuota: quota })
    })
    await openUser(user.value.id)
  } catch (err) {
    fail(err)
  } finally {
    busy.value = false
  }
}

async function saveName() {
  if (!user.value) return
  busy.value = true
  error.value = ''
  try {
    await api(`/api/admin/users/${user.value.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ displayName: displayName.value.trim() })
    })
    await openUser(user.value.id)
  } catch (err) {
    fail(err)
  } finally {
    busy.value = false
  }
}

async function adjust() {
  if (!user.value) return
  busy.value = true
  error.value = ''
  try {
    await api(`/api/admin/users/${user.value.id}/zhidou`, {
      method: 'POST',
      body: JSON.stringify({
        amount: Number(amount.value),
        reason: reason.value,
        note: note.value.trim()
      })
    })
    note.value = ''
    await openUser(user.value.id)
  } catch (err) {
    fail(err)
  } finally {
    busy.value = false
  }
}

async function toggleClassOwner() {
  if (!user.value) return
  busy.value = true
  error.value = ''
  try {
    await api(`/api/admin/users/${user.value.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ classOwnerEnabled: !user.value.classOwnerEnabled })
    })
    await openUser(user.value.id)
  } catch (err) {
    fail(err)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section>
    <h2>搜索用户</h2>
    <form @submit.prevent="search">
      <label>账号或显示名 <input v-model="query" placeholder="输入账号" /></label>
      <div class="actions"><button type="submit">搜索</button></div>
    </form>
    <p class="error">{{ error }}</p>
    <div class="list" style="margin-top: 0.8rem">
      <button
        v-for="row in results"
        :key="row.id"
        type="button"
        :class="{ picked: user?.id === row.id }"
        @click="openUser(row.id)"
      >
        {{ row.username }} · {{ row.displayName || '未命名' }} · 知豆 {{ row.zhidou }}
      </button>
    </div>
  </section>

  <section v-if="user">
    <h2>{{ user.username }}</h2>
    <p class="muted">套餐 {{ user.plan }}<span v-if="user.isAdmin"> · 管理员</span></p>
    <p>知豆 <strong class="online">{{ user.zhidou }}</strong></p>
    <p>
      班级群主资格
      <strong>{{ user.classOwnerEnabled ? '已开通' : '未开通' }}</strong>
    </p>
    <p class="muted">
      已创建班级 {{ user.classGroupCount }} / {{ user.classGroupQuotaEffective }}（全局默认 {{ user.classGroupDefaultQuota }}）
    </p>
    <div class="actions">
      <button type="button" :disabled="busy" @click="toggleClassOwner">
        {{ user.classOwnerEnabled ? '关闭班级群主资格' : '开通班级群主资格' }}
      </button>
    </div>
    <label>可创建班级数（留空使用全局默认）
      <input
        v-model="classGroupQuotaInput"
        type="number"
        min="0"
        max="1000"
        step="1"
        :placeholder="`默认 ${user.classGroupDefaultQuota}`"
      />
    </label>
    <div class="actions">
      <button type="button" :disabled="busy" @click="saveClassGroupQuota">保存可创建班级数</button>
    </div>
    <label>显示名 <input v-model="displayName" maxlength="32" /></label>
    <div class="actions"><button class="ghost" type="button" :disabled="busy" @click="saveName">保存显示名</button></div>

    <h2 style="margin-top: 1.2rem">增减知豆</h2>
    <label>原因
      <select v-model="reason">
        <option v-for="item in reasons" :key="item.code" :value="item.code">{{ item.label }}</option>
      </select>
    </label>
    <label>数量 <input v-model.number="amount" type="number" min="1" step="1" /></label>
    <label>备注 <input v-model="note" maxlength="200" placeholder="例如：春节活动" /></label>
    <div class="actions">
      <button type="button" :disabled="busy" @click="adjust">{{ reason === 'gift' ? '赠送' : '扣减' }}</button>
    </div>
    <h2 style="margin-top: 1.2rem">流水</h2>
    <p v-if="!user.entries.length" class="muted">还没有记录</p>
    <div v-for="entry in user.entries" :key="entry.id" class="entry">
      <span>{{ when(entry.createdAt) }}</span>
      <span>{{ entry.title || reasonLabel(entry.reason) }} {{ entry.delta > 0 ? '+' : '' }}{{ entry.delta }}</span>
      <span>结余 {{ entry.balanceAfter }}</span>
      <span>{{ entry.note || '无备注' }} · {{ entry.actor || '管理员' }}</span>
    </div>
  </section>
</template>
