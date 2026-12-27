<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { AdminAuthError, api } from './api'
import { canManageUsers, isSuperAdmin, normalizeRole, roleLabel, type AdminRole } from './roles'

const props = defineProps<{ role?: AdminRole }>()
const emit = defineEmits<{ logout: [] }>()

type WechatFlags = {
  miniProgram: boolean
  officialAccount: boolean
  websiteApp: boolean
}

type UserRow = {
  id: string
  username: string
  displayName: string | null
  nickname: string
  wxNickname: string | null
  wxAvatarUrl: string | null
  phone: string | null
  isGuest: boolean
  zhidou: number
  plan: string
  isAdmin: boolean
  adminRole: string
  disabledAt: string | null
  disabledReason: string
  mergedIntoId: string | null
  tags: string
  classOwnerEnabled: boolean
  classGroupQuota: number | null
  createdAt: string
  lastLoginAt: string | null
  lastLoginSource: string | null
  lastPaidAt: string | null
  learnerCount: number
  wechat: WechatFlags
}

type UserListResponse = {
  total: number
  page: number
  limit: number
  items: UserRow[]
}

type LearnerRow = {
  id: string
  name: string
  activeSubject: string
  createdAt: string
}

type SessionRow = {
  id: string
  ip: string
  userAgent: string
  createdAt: string
  lastUsedAt: string
  revoked: boolean
}

type UserOrderRow = {
  id: string
  planCode: string
  planName: string
  amountCents: number
  refundedCents: number
  status: string
  provider: string
  channel: string | null
  createdAt: string
  paidAt: string | null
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

type UserDetail = Omit<UserRow, 'learnerCount' | 'wechat'> & {
  wxOpenId: string | null
  wxOaOpenId: string | null
  wxWebOpenId: string | null
  wxUnionId: string | null
  wxProfileUpdatedAt: string | null
  hasOnboarded: boolean
  activeRole: string
  activeSubject: string
  planExpiresAt: string | null
  twoFactorEnabled: boolean
  adminNote: string
  wechat: {
    bound: WechatFlags
    miniProgramOpenId: string | null
    officialAccountOpenId: string | null
    websiteAppOpenId: string | null
    unionId: string | null
    nickname: string | null
    avatarUrl: string | null
    profileUpdatedAt: string | null
  }
  classGroupQuotaEffective: number
  classGroupDefaultQuota: number
  classGroupCount: number
  learners: LearnerRow[]
  recentSessions: SessionRow[]
  recentOrders: UserOrderRow[]
  ordersSummary: {
    paidCount: number
    paidTotalCents: number
    refundedTotalCents: number
    netPaidCents: number
  }
  entries: Entry[]
}

const reasons = [
  { code: 'gift', label: '活动赠送' },
  { code: 'consume', label: '消耗' },
  { code: 'deduct', label: '扣除' }
]

const loginSourceLabels: Record<string, string> = {
  mp: '微信小程序',
  oa: '微信内网页（公众号）',
  web: '电脑网页（微信扫码）',
  mobile_web: '手机网页（账号密码）',
  desktop_web: '电脑网页（账号密码）',
  phone_mobile: '手机网页（手机号验证码）',
  phone_desktop: '电脑网页（手机号验证码）',
  account_merge: '账号合并（切换保留）'
}

const planLabels: Record<string, string> = {
  free: '免费版',
  premium: '会员'
}

const pageSize = 20
const query = ref('')
const sort = ref<'recent_login' | 'recent_register' | 'recent_payment'>('recent_login')
const page = ref(1)
const total = ref(0)
const results = ref<UserRow[]>([])
const listLoading = ref(false)
const user = ref<UserDetail | null>(null)
const detailRef = ref<HTMLElement | null>(null)
const displayName = ref('')
const classGroupQuotaInput = ref('')
const amount = ref(10)
const reason = ref('gift')
const note = ref('')
const error = ref('')
const notice = ref('')
const busy = ref(false)

const role = computed(() => normalizeRole(props.role))
const canManage = computed(() => canManageUsers(role.value))
const canManageRole = computed(() => isSuperAdmin(role.value))

const disableReason = ref('')
const phoneInput = ref('')
const adminNoteInput = ref('')
const tagsInput = ref('')
const adminRoleInput = ref('')

const mergeOpen = ref(false)
const mergeTarget = ref('')
const mergePassword = ref('')
const mergeCode = ref('')
const mergeError = ref('')
const merging = ref(false)

const showAllSessions = ref(false)
const allSessions = ref<Array<SessionRow & { revokedAt: string | null }>>([])
const sessionPage = ref(1)
const sessionTotal = ref(0)
const sessionsLoading = ref(false)
const sessionTotalPages = computed(() => Math.max(1, Math.ceil(sessionTotal.value / 50)))

const totalPages = () => Math.max(1, Math.ceil(total.value / pageSize))

function reasonLabel(code: string) {
  if (code === 'daily') return '每日赠送'
  if (code === 'wrong') return '答错'
  return reasons.find(item => item.code === code)?.label || code
}

function when(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

function yuan(cents: number) {
  return `¥${(Number(cents || 0) / 100).toFixed(2)}`
}

function planText(plan?: string | null) {
  if (!plan) return '免费版'
  return planLabels[plan] || plan
}

function loginSourceText(code?: string | null) {
  if (!code) return '未知（老账号）'
  return loginSourceLabels[code] || code
}

function subjectText(subject?: string | null) {
  return subject === 'chinese' ? '语文' : '英语'
}

function wechatBindingText(flags?: WechatFlags | null) {
  if (!flags) return '未绑定微信'
  const parts: string[] = []
  if (flags.miniProgram) parts.push('小程序')
  if (flags.officialAccount) parts.push('公众号网页')
  if (flags.websiteApp) parts.push('电脑网页扫码')
  return parts.length > 0 ? parts.join(' / ') : '未绑定微信'
}

function splitTags(value: string): string[] {
  return String(value || '')
    .split(/[,，、\s]+/)
    .map(item => item.trim())
    .filter(Boolean)
}

function bindingTags(u: UserDetail): string[] {
  const tags: string[] = []
  if (u.disabledAt) tags.push('已禁用')
  if (u.mergedIntoId) tags.push('已合并')
  if (u.isGuest) tags.push('未绑定手机号')
  if (u.isAdmin) tags.push(`管理员 · ${roleLabel(u.adminRole)}`)
  if (u.phone) tags.push('已绑定手机号')
  if (u.wechat.bound.miniProgram) tags.push('微信小程序')
  if (u.wechat.bound.officialAccount) tags.push('公众号网页')
  if (u.wechat.bound.websiteApp) tags.push('电脑网页扫码')
  if (
    !u.isGuest &&
    !u.phone &&
    !u.wechat.bound.miniProgram &&
    !u.wechat.bound.officialAccount &&
    !u.wechat.bound.websiteApp
  ) {
    tags.push('账号密码')
  }
  if (u.plan && u.plan !== 'free') tags.push(`套餐 ${planText(u.plan)}`)
  for (const tag of splitTags(u.tags)) tags.push(tag)
  return tags
}

function hasWechatBinding(flags: WechatFlags) {
  return flags.miniProgram || flags.officialAccount || flags.websiteApp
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

function fail(err: unknown) {
  if (err instanceof AdminAuthError) {
    emit('logout')
    return
  }
  error.value = err instanceof Error ? err.message : '请求失败'
}

async function loadUsers(resetPage = false) {
  if (resetPage) page.value = 1
  error.value = ''
  listLoading.value = true
  try {
    const params = new URLSearchParams()
    if (query.value.trim()) params.set('q', query.value.trim())
    params.set('sort', sort.value)
    params.set('page', String(page.value))
    params.set('limit', String(pageSize))
    const data = await api<UserListResponse>(`/api/admin/users?${params.toString()}`)
    results.value = data.items || []
    total.value = data.total || 0
  } catch (err) {
    fail(err)
  } finally {
    listLoading.value = false
  }
}

function resetFilters() {
  query.value = ''
  sort.value = 'recent_login'
  void loadUsers(true)
}

function goPage(next: number) {
  if (next < 1 || next > totalPages()) return
  page.value = next
  void loadUsers(false)
}

async function openUser(id: string) {
  error.value = ''
  notice.value = ''
  try {
    user.value = await api<UserDetail>(`/api/admin/users/${id}`)
    displayName.value = user.value.displayName || user.value.username
    classGroupQuotaInput.value =
      user.value.classGroupQuota == null ? '' : String(user.value.classGroupQuota)
    disableReason.value = user.value.disabledReason || ''
    phoneInput.value = user.value.phone || ''
    adminNoteInput.value = user.value.adminNote || ''
    tagsInput.value = user.value.tags || ''
    adminRoleInput.value = user.value.isAdmin ? user.value.adminRole || 'super_admin' : ''
    showAllSessions.value = false
    allSessions.value = []
    sessionPage.value = 1
    sessionTotal.value = 0
    await nextTick()
    detailRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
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
  const nextName = displayName.value.trim()
  if (!nextName) {
    error.value = '请填写账号昵称'
    return
  }
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    await api(`/api/admin/users/${user.value.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ displayName: nextName })
    })
    await Promise.all([openUser(user.value.id), loadUsers(false)])
    notice.value = '昵称已保存'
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
  notice.value = ''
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
    await Promise.all([openUser(user.value.id), loadUsers(false)])
    notice.value = '知豆已调整'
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
  notice.value = ''
  try {
    await api(`/api/admin/users/${user.value.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ classOwnerEnabled: !user.value.classOwnerEnabled })
    })
    await Promise.all([openUser(user.value.id), loadUsers(false)])
    notice.value = '班级群主资格已更新'
  } catch (err) {
    fail(err)
  } finally {
    busy.value = false
  }
}

async function patchUser(payload: Record<string, unknown>, okMessage: string) {
  if (!user.value || busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    await api(`/api/admin/users/${user.value.id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    })
    const id = user.value.id
    await Promise.all([openUser(id), loadUsers(false)])
    notice.value = okMessage
  } catch (err) {
    fail(err)
  } finally {
    busy.value = false
  }
}

async function toggleDisabled() {
  if (!user.value) return
  if (user.value.disabledAt) {
    await patchUser({ disabled: false }, '账号已解除禁用')
    return
  }
  await patchUser({ disabled: true, disabledReason: disableReason.value.trim() }, '账号已禁用并强制下线')
}

async function savePhone() {
  if (!user.value) return
  const raw = phoneInput.value.trim()
  if (raw.length > 0 && !/^1[3-9]\d{9}$/.test(raw)) {
    error.value = '请输入正确的 11 位手机号'
    return
  }
  await patchUser({ phone: raw.length > 0 ? raw : null }, raw.length > 0 ? '手机号已保存' : '手机号已清空')
}

async function saveAdminMeta() {
  await patchUser(
    { adminNote: adminNoteInput.value.trim(), tags: tagsInput.value.trim() },
    '备注与标签已保存'
  )
}

async function saveAdminRole() {
  await patchUser(
    { adminRole: adminRoleInput.value ? adminRoleInput.value : null },
    '管理员角色已更新'
  )
}

async function forceLogout() {
  if (!user.value || busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    const id = user.value.id
    await api(`/api/admin/users/${id}/logout-all`, { method: 'POST' })
    await openUser(id)
    notice.value = '已强制下线该账号的全部设备'
  } catch (err) {
    fail(err)
  } finally {
    busy.value = false
  }
}

async function loadAllSessions(resetPage = false) {
  if (!user.value) return
  if (resetPage) sessionPage.value = 1
  sessionsLoading.value = true
  error.value = ''
  try {
    const params = new URLSearchParams()
    params.set('page', String(sessionPage.value))
    params.set('limit', '50')
    const data = await api<{
      total: number
      page: number
      limit: number
      items: Array<SessionRow & { revokedAt: string | null }>
    }>(`/api/admin/users/${user.value.id}/sessions?${params.toString()}`)
    allSessions.value = data.items || []
    sessionTotal.value = data.total || 0
    showAllSessions.value = true
  } catch (err) {
    fail(err)
  } finally {
    sessionsLoading.value = false
  }
}

function goSessionPage(next: number) {
  if (next < 1 || next > sessionTotalPages.value) return
  sessionPage.value = next
  void loadAllSessions(false)
}

function openMerge() {
  mergeTarget.value = ''
  mergePassword.value = ''
  mergeCode.value = ''
  mergeError.value = ''
  mergeOpen.value = true
}

function closeMerge() {
  if (merging.value) return
  mergeOpen.value = false
  mergePassword.value = ''
  mergeCode.value = ''
  mergeError.value = ''
}

async function submitMerge() {
  if (!user.value || merging.value) return
  mergeError.value = ''
  const target = mergeTarget.value.trim()
  if (!target) {
    mergeError.value = '请输入要合并到的目标账号 ID'
    return
  }
  if (mergePassword.value.length === 0) {
    mergeError.value = '请输入管理员密码'
    return
  }
  const code = mergeCode.value.trim()
  if (code.length > 0 && !/^\d{6}$/.test(code)) {
    mergeError.value = '两步验证码应为 6 位数字'
    return
  }
  const sourceId = user.value.id
  merging.value = true
  try {
    const payload: Record<string, unknown> = {
      sourceUserId: sourceId,
      targetUserId: target,
      password: mergePassword.value
    }
    if (code) payload.code = code
    await api('/api/admin/users/merge', {
      method: 'POST',
      body: JSON.stringify(payload)
    })
    mergeOpen.value = false
    mergePassword.value = ''
    mergeCode.value = ''
    await Promise.all([openUser(sourceId), loadUsers(false)])
    notice.value = `当前账号已合并到 ${target}，来源账号已停用并退出所有设备`
  } catch (err) {
    if (err instanceof AdminAuthError) {
      emit('logout')
      return
    }
    mergeError.value = err instanceof Error ? err.message : '合并账号失败'
  } finally {
    merging.value = false
  }
}

onMounted(() => {
  void loadUsers(true)
})
</script>

<template>
  <section>
    <h2>用户列表</h2>
    <form class="filters" @submit.prevent="loadUsers(true)">
      <label>搜索用户
        <input v-model="query" placeholder="昵称 / 账号 / 手机号 / 微信昵称" />
      </label>
      <label>排序
        <select v-model="sort" @change="loadUsers(true)">
          <option value="recent_login">最近登录优先（默认）</option>
          <option value="recent_register">最近注册优先</option>
          <option value="recent_payment">最近支付优先</option>
        </select>
      </label>
      <div class="actions">
        <button type="submit" :disabled="listLoading">{{ listLoading ? '加载中…' : '搜索' }}</button>
        <button type="button" class="ghost" :disabled="listLoading" @click="resetFilters">重置</button>
      </div>
    </form>
    <p class="error">{{ error }}</p>
    <p v-if="notice" class="notice">{{ notice }}</p>

    <div v-if="results.length" class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>用户</th>
            <th>最近登录来源</th>
            <th>学习者</th>
            <th>手机号</th>
            <th>知豆</th>
            <th>最近登录</th>
            <th>注册时间</th>
            <th>最近支付</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in results"
            :key="row.id"
            class="clickable-row"
            :class="{ selected: user?.id === row.id }"
            @click="openUser(row.id)"
          >
            <td>
              <div class="user-cell">
                <img v-if="row.wxAvatarUrl" :src="row.wxAvatarUrl" class="avatar-xs" alt="" referrerpolicy="no-referrer" />
                <div>
                  <strong>{{ row.nickname }}</strong>
                  <span class="muted small">
                    {{ row.username }}
                    <span v-if="row.isGuest" class="tag warn">未绑定手机号</span>
                    <span v-if="row.disabledAt" class="tag danger">已禁用</span>
                    <span v-if="row.mergedIntoId" class="tag danger">已合并</span>
                    <span v-if="row.isAdmin" class="tag">管理员</span>
                  </span>
                </div>
              </div>
            </td>
            <td>
              <span>{{ loginSourceText(row.lastLoginSource) }}</span>
              <span class="muted small">{{ wechatBindingText(row.wechat) }}</span>
            </td>
            <td>{{ row.learnerCount }}</td>
            <td>{{ row.phone || '—' }}</td>
            <td>{{ row.zhidou }}</td>
            <td>{{ when(row.lastLoginAt) }}</td>
            <td>{{ when(row.createdAt) }}</td>
            <td>{{ when(row.lastPaidAt) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else-if="!listLoading" class="muted">没有找到用户</p>

    <div class="pager">
      <button class="ghost" type="button" :disabled="page <= 1 || listLoading" @click="goPage(page - 1)">上一页</button>
      <span class="muted">第 {{ page }} / {{ totalPages() }} 页 · 共 {{ total }} 个用户</span>
      <button class="ghost" type="button" :disabled="page >= totalPages() || listLoading" @click="goPage(page + 1)">下一页</button>
    </div>
  </section>

  <section v-if="user" ref="detailRef">
    <div class="detail-head">
      <div class="user-cell">
        <img v-if="user.wechat.avatarUrl" :src="user.wechat.avatarUrl" class="avatar-md" alt="" referrerpolicy="no-referrer" />
        <div>
          <h2>{{ user.nickname }}</h2>
          <p class="muted">用户名 {{ user.username }} · 账号 ID {{ user.id }}</p>
        </div>
      </div>
      <button class="ghost" type="button" @click="user = null">关闭详情</button>
    </div>
    <p class="error">{{ error }}</p>
    <p v-if="notice" class="notice">{{ notice }}</p>

    <div class="tag-row">
      <span v-for="tag in bindingTags(user)" :key="tag" class="tag">{{ tag }}</span>
    </div>

    <h3>账号信息</h3>
    <div class="info-grid">
      <div><span>账号昵称</span><strong>{{ user.displayName || '未设置' }}</strong></div>
      <div><span>用户名</span><strong>{{ user.username }}</strong></div>
      <div><span>注册时间</span><strong>{{ when(user.createdAt) }}</strong></div>
      <div><span>最近登录时间</span><strong>{{ when(user.lastLoginAt) }}</strong></div>
      <div><span>最近登录来源</span><strong>{{ loginSourceText(user.lastLoginSource) }}</strong></div>
      <div><span>最近支付时间</span><strong>{{ when(user.lastPaidAt) }}</strong></div>
      <div>
        <span>手机号</span>
        <strong>{{ user.phone || '未绑定手机号' }}</strong>
      </div>
      <div>
        <span>账号类型</span>
        <strong>{{ user.isGuest ? '微信账号（未绑定手机号）' : '正式账号' }}</strong>
      </div>
      <div>
        <span>当前套餐</span>
        <strong>{{ planText(user.plan) }}<template v-if="user.planExpiresAt"> · 到期 {{ when(user.planExpiresAt) }}</template></strong>
      </div>
      <div><span>知豆</span><strong class="online-inline">{{ user.zhidou }}</strong></div>
      <div><span>两步验证</span><strong>{{ user.twoFactorEnabled ? '已开启' : '未开启' }}</strong></div>
      <div><span>当前身份</span><strong>{{ user.activeRole === 'student' ? '学习者' : '家长' }} · {{ subjectText(user.activeSubject) }}</strong></div>
      <div>
        <span>账号状态</span>
        <strong>
          <span class="tag" :class="user.disabledAt ? 'danger' : 'ok'">{{ user.disabledAt ? '已禁用' : '正常' }}</span>
          <template v-if="user.disabledAt"> · 禁用时间 {{ when(user.disabledAt) }}</template>
          <template v-if="user.disabledReason"> · {{ user.disabledReason }}</template>
        </strong>
      </div>
      <div><span>管理员角色</span><strong>{{ user.isAdmin ? roleLabel(user.adminRole) : '普通用户' }}</strong></div>
      <div><span>用户标签</span><strong>{{ user.tags || '无' }}</strong></div>
      <div><span>管理员备注</span><strong style="white-space: pre-wrap">{{ user.adminNote || '无' }}</strong></div>
      <div v-if="user.mergedIntoId"><span>已合并到</span><code>{{ user.mergedIntoId }}</code></div>
    </div>

    <h3>学习者（{{ user.learners.length }} 个）</h3>
    <p v-if="!user.learners.length" class="muted">还没有添加学习者</p>
    <div v-else class="sub-list">
      <div v-for="learner in user.learners" :key="learner.id" class="sub-item">
        <strong>{{ learner.name }}</strong>
        <span class="muted">{{ subjectText(learner.activeSubject) }} · 创建于 {{ when(learner.createdAt) }}</span>
      </div>
    </div>

    <h3>微信信息与登录授权</h3>
    <div v-if="user.wechat.nickname || user.wechat.avatarUrl" class="wechat-card">
      <img v-if="user.wechat.avatarUrl" :src="user.wechat.avatarUrl" class="avatar-md" alt="" referrerpolicy="no-referrer" />
      <div>
        <strong>{{ user.wechat.nickname || '未获取到昵称' }}</strong>
        <p class="muted">微信资料授权时间：{{ when(user.wechat.profileUpdatedAt) }}</p>
      </div>
    </div>
    <p v-else-if="hasWechatBinding(user.wechat.bound)" class="muted">
      未授权微信昵称和头像（登录时只获取了 openid）。
    </p>
    <p v-else class="muted">未绑定微信。</p>
    <div class="info-grid">
      <div><span>小程序 openid</span><code>{{ user.wechat.miniProgramOpenId || '未绑定' }}</code></div>
      <div><span>公众号网页 openid</span><code>{{ user.wechat.officialAccountOpenId || '未绑定' }}</code></div>
      <div><span>电脑网页扫码 openid</span><code>{{ user.wechat.websiteAppOpenId || '未绑定' }}</code></div>
      <div><span>UnionID</span><code>{{ user.wechat.unionId || '未绑定' }}</code></div>
    </div>

    <div class="section-head">
      <h3>{{ showAllSessions ? `全部登录设备记录（共 ${sessionTotal} 条）` : '最近登录设备' }}</h3>
      <div class="actions">
        <button v-if="!showAllSessions" type="button" class="ghost" :disabled="sessionsLoading" @click="loadAllSessions(true)">
          {{ sessionsLoading ? '加载中…' : '查看全部登录记录' }}
        </button>
        <button v-else type="button" class="ghost" :disabled="sessionsLoading" @click="loadAllSessions(false)">刷新</button>
      </div>
    </div>
    <template v-if="!showAllSessions">
      <p v-if="!user.recentSessions.length" class="muted">暂无设备登录记录</p>
      <div v-else class="table-wrap">
        <table class="data-table compact">
          <thead>
            <tr>
              <th>时间</th>
              <th>IP</th>
              <th>设备 / UA</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="session in user.recentSessions" :key="session.id">
              <td>{{ when(session.lastUsedAt || session.createdAt) }}</td>
              <td>{{ session.ip || '—' }}</td>
              <td class="ua-cell">{{ session.userAgent || '—' }}</td>
              <td>
                <span class="tag" :class="{ warn: session.revoked }">{{ session.revoked ? '已退出' : '有效' }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
    <template v-else>
      <p v-if="!allSessions.length" class="muted">暂无设备登录记录</p>
      <div v-else class="table-wrap">
        <table class="data-table compact">
          <thead>
            <tr>
              <th>登录时间</th>
              <th>最近使用</th>
              <th>IP</th>
              <th>设备 / UA</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="session in allSessions" :key="session.id">
              <td>{{ when(session.createdAt) }}</td>
              <td>{{ when(session.lastUsedAt) }}</td>
              <td>{{ session.ip || '—' }}</td>
              <td class="ua-cell">{{ session.userAgent || '—' }}</td>
              <td>
                <span class="tag" :class="{ warn: session.revoked }">{{ session.revoked ? '已退出' : '有效' }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="pager">
        <button class="ghost" type="button" :disabled="sessionPage <= 1 || sessionsLoading" @click="goSessionPage(sessionPage - 1)">上一页</button>
        <span class="muted">第 {{ sessionPage }} / {{ sessionTotalPages }} 页</span>
        <button class="ghost" type="button" :disabled="sessionPage >= sessionTotalPages || sessionsLoading" @click="goSessionPage(sessionPage + 1)">下一页</button>
      </div>
    </template>

    <h3>
      消费记录
      <span class="muted small">
        已支付 {{ user.ordersSummary.paidCount }} 笔 · 实付 {{ yuan(user.ordersSummary.netPaidCents) }}（累计 {{ yuan(user.ordersSummary.paidTotalCents) }}，已退 {{ yuan(user.ordersSummary.refundedTotalCents) }}）
      </span>
    </h3>
    <p v-if="!user.recentOrders.length" class="muted">还没有订单</p>
    <div v-else class="table-wrap">
      <table class="data-table compact">
        <thead>
          <tr>
            <th>时间</th>
            <th>商品</th>
            <th>金额</th>
            <th>状态</th>
            <th>支付时间</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="order in user.recentOrders" :key="order.id">
            <td>{{ when(order.createdAt) }}</td>
            <td>{{ order.planName }}</td>
            <td>{{ yuan(order.amountCents) }}<span v-if="order.refundedCents > 0" class="muted small">（已退 {{ yuan(order.refundedCents) }}）</span></td>
            <td>{{ orderStateText(order.status, order.refundedCents, order.amountCents) }}</td>
            <td>{{ when(order.paidAt) }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <h3>管理操作</h3>
    <p>
      班级群主资格 <strong>{{ user.classOwnerEnabled ? '已开通' : '未开通' }}</strong>
    </p>
    <p class="muted">
      已创建班级 {{ user.classGroupCount }} / {{ user.classGroupQuotaEffective }}（全局默认 {{ user.classGroupDefaultQuota }}）
    </p>
    <div v-if="canManage" class="actions">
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
        :disabled="!canManage"
        :placeholder="`默认 ${user.classGroupDefaultQuota}`"
      />
    </label>
    <div v-if="canManage" class="actions">
      <button type="button" :disabled="busy" @click="saveClassGroupQuota">保存可创建班级数</button>
    </div>
    <label>账号昵称 <input v-model="displayName" maxlength="32" :disabled="!canManage" /></label>
    <div v-if="canManage" class="actions"><button class="ghost" type="button" :disabled="busy" @click="saveName">保存账号昵称</button></div>
    <p v-if="!canManage" class="muted small">当前角色只读，修改用户资料与知豆需要超级管理员或运营角色。</p>

    <h3>用户风控与运营</h3>
    <p v-if="!canManage" class="muted">当前角色只读，账号风控与运营操作需要超级管理员或运营角色。</p>
    <template v-else>
      <div class="split-2">
        <div>
          <p>
            账号状态
            <span class="tag" :class="user.disabledAt ? 'danger' : 'ok'">{{ user.disabledAt ? '已禁用' : '正常' }}</span>
          </p>
          <template v-if="!user.disabledAt">
            <label>禁用原因 <input v-model="disableReason" maxlength="200" placeholder="例如：违规刷单" /></label>
            <div class="actions">
              <button type="button" class="danger" :disabled="busy" @click="toggleDisabled">禁用账号</button>
              <button type="button" class="ghost" :disabled="busy" @click="forceLogout">强制下线全部设备</button>
            </div>
          </template>
          <template v-else>
            <p class="muted">禁用原因：{{ user.disabledReason || '未填写' }} · 禁用时间 {{ when(user.disabledAt) }}</p>
            <div class="actions">
              <button type="button" :disabled="busy" @click="toggleDisabled">解除禁用</button>
              <button type="button" class="ghost" :disabled="busy" @click="forceLogout">强制下线全部设备</button>
            </div>
          </template>
        </div>
        <div>
          <label>手机号（留空保存可解绑）
            <input v-model="phoneInput" inputmode="numeric" maxlength="11" placeholder="11 位手机号" />
          </label>
          <div class="actions">
            <button type="button" :disabled="busy" @click="savePhone">保存手机号</button>
          </div>
          <p class="muted small">用于合并/补绑账号，修改会记录审计日志。</p>
        </div>
      </div>

      <template v-if="canManageRole">
        <label>管理员角色
          <select v-model="adminRoleInput">
            <option value="">普通用户（无后台权限）</option>
            <option value="super_admin">超级管理员（全部权限）</option>
            <option value="ops">运营（用户 / 知豆 / 内容 / 配置）</option>
            <option value="support">客服（查看 + 处理反馈）</option>
            <option value="finance">财务（订单退款 / 财务对账 / 导出）</option>
          </select>
        </label>
        <div class="actions">
          <button type="button" :disabled="busy" @click="saveAdminRole">保存管理员角色</button>
        </div>
      </template>

      <div class="split-2">
        <label>用户标签（逗号或空格分隔）
          <input v-model="tagsInput" maxlength="200" placeholder="例如：重点用户 家长" />
        </label>
        <label>管理员备注
          <textarea v-model="adminNoteInput" maxlength="1000" placeholder="仅后台可见的用户备注" />
        </label>
      </div>
      <div class="actions">
        <button type="button" :disabled="busy" @click="saveAdminMeta">保存备注与标签</button>
      </div>

      <template v-if="canManageRole">
        <h3>合并重复账号</h3>
        <p class="muted">
          把当前账号（来源账号）的学习者、订单、权益、班级、知豆和 AI 点数合并到另一个目标账号；
          完成后来源账号会被停用并退出所有设备。需要再次输入管理员密码确认。
        </p>
        <div class="actions">
          <button type="button" class="danger" @click="openMerge">合并当前账号到…</button>
        </div>
      </template>
    </template>

    <template v-if="canManage">
      <h3>增减知豆</h3>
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
    </template>

    <h3>知豆流水</h3>
    <p v-if="!user.entries.length" class="muted">还没有记录</p>
    <div v-for="entry in user.entries" :key="entry.id" class="entry">
      <span>{{ when(entry.createdAt) }}</span>
      <span>{{ entry.title || reasonLabel(entry.reason) }} {{ entry.delta > 0 ? '+' : '' }}{{ entry.delta }}</span>
      <span>结余 {{ entry.balanceAfter }}</span>
      <span>{{ entry.note || '无备注' }} · {{ entry.actor || '管理员' }}</span>
    </div>
  </section>

  <div v-if="mergeOpen && user" class="modal-mask" role="dialog" aria-modal="true" aria-label="确认合并账号">
    <div class="modal">
      <h2>确认合并账号</h2>
      <div class="summary-box">
        <p>来源账号（将被停用）：<strong>{{ user.nickname }}</strong>（{{ user.username }}）</p>
        <p class="muted">账号 ID <code>{{ user.id }}</code></p>
      </div>
      <label>目标账号 ID（合并到该账号）
        <input v-model="mergeTarget" placeholder="粘贴目标用户的账号 ID" />
      </label>
      <label>管理员密码（必须输入）
        <input v-model="mergePassword" type="password" autocomplete="current-password" placeholder="输入当前管理员登录密码" />
      </label>
      <label>两步验证码（已开启 2FA 时填写）
        <input v-model="mergeCode" inputmode="numeric" maxlength="6" placeholder="6 位验证码，未开启可留空" />
      </label>
      <p class="error">{{ mergeError }}</p>
      <div class="actions">
        <button type="button" class="danger" :disabled="merging || !mergeTarget.trim() || mergePassword.length === 0" @click="submitMerge">
          {{ merging ? '合并中…' : '确认合并' }}
        </button>
        <button type="button" class="ghost" :disabled="merging" @click="closeMerge">取消</button>
      </div>
      <p class="muted small">
        合并会迁移学习者、订单、退款、订阅、权益、班级、知豆、AI 点数、反馈等数据；来源账号的学习者/权益等会转入目标账号，操作不可撤销，请确认目标账号 ID 无误。
      </p>
    </div>
  </div>
</template>
