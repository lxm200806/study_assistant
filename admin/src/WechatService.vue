<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { AdminAuthError, api } from './api'
import { canReplyWechatService, normalizeRole, type AdminRole } from './roles'

const props = defineProps<{ role?: AdminRole }>()
const emit = defineEmits<{ logout: [] }>()

type LinkedUser = {
  id: string
  username: string
  displayName: string
  phone: string
  wxNickname: string
  wxAvatarUrl: string
  plan: string
  isGuest: boolean
  disabled: boolean
}

type ConversationRow = {
  openid: string
  linkedUser: LinkedUser | null
  subscribed: boolean
  followerKnown: boolean
  scene: string
  lastMessage: { direction: string; msgType: string; content: string; createdAt: string } | null
  lastMessageAt: string | null
  unreadCount: number
}

type ConversationResponse = {
  total: number
  page: number
  limit: number
  unreadTotal: number
  items: ConversationRow[]
}

type MessageRow = {
  id: string
  direction: string
  msgType: string
  event: string
  eventKey: string
  content: string
  repliedBy: string | null
  readAt: string | null
  createdAt: string
}

type ConversationDetail = {
  openid: string
  user: LinkedUser | null
  follower: {
    subscribed: boolean
    scene: string
    subscribedAt: string | null
    unsubscribedAt: string | null
  } | null
  canReply: boolean
  lastInboundAt: string | null
  replyWindowExpiresAt: string | null
  messages: MessageRow[]
}

const msgTypeLabels: Record<string, string> = {
  text: '文字',
  image: '图片',
  voice: '语音',
  video: '视频',
  location: '位置',
  link: '链接',
  event: '事件'
}

const pageSize = 20
const query = ref('')
const page = ref(1)
const total = ref(0)
const unreadTotal = ref(0)
const items = ref<ConversationRow[]>([])
const loading = ref(false)
const error = ref('')
const notice = ref('')
const selected = ref<ConversationRow | null>(null)
const detail = ref<ConversationDetail | null>(null)
const detailLoading = ref(false)
const detailError = ref('')
const replyText = ref('')
const sending = ref(false)
const detailRef = ref<HTMLElement | null>(null)

const role = computed(() => normalizeRole(props.role))
const canReply = computed(() => canReplyWechatService(role.value))

const totalPages = () => Math.max(1, Math.ceil(total.value / pageSize))

function when(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

function shortOpenid(openid: string) {
  return openid.length > 14 ? `${openid.slice(0, 6)}…${openid.slice(-4)}` : openid
}

function msgTypeLabel(msgType: string) {
  return msgTypeLabels[msgType] || msgType
}

function preview(content: string) {
  const text = String(content || '')
  return text.length > 80 ? `${text.slice(0, 80)}…` : text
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
    params.set('page', String(page.value))
    params.set('limit', String(pageSize))
    const data = await api<ConversationResponse>(`/api/admin/wechat-oa/conversations?${params.toString()}`)
    items.value = data.items || []
    total.value = data.total || 0
    unreadTotal.value = data.unreadTotal || 0
    if (selected.value) {
      const refreshed = items.value.find(row => row.openid === selected.value?.openid)
      if (refreshed) selected.value = refreshed
    }
  } catch (err) {
    fail(err)
  } finally {
    loading.value = false
  }
}

async function loadDetail(openid: string) {
  detailLoading.value = true
  detailError.value = ''
  try {
    const data = await api<ConversationDetail>(
      `/api/admin/wechat-oa/messages?openid=${encodeURIComponent(openid)}`
    )
    detail.value = data
    await load(false)
  } catch (err) {
    if (err instanceof AdminAuthError) {
      emit('logout')
      return
    }
    detailError.value = err instanceof Error ? err.message : '加载会话失败'
  } finally {
    detailLoading.value = false
  }
}

function pickRow(row: ConversationRow) {
  notice.value = ''
  detailError.value = ''
  selected.value = row
  detail.value = null
  replyText.value = ''
  void loadDetail(row.openid)
  void nextTick(() => {
    detailRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  })
}

async function refreshDetail() {
  if (!selected.value) return
  notice.value = ''
  await loadDetail(selected.value.openid)
}

async function sendReply() {
  const openid = selected.value?.openid || detail.value?.openid
  const content = replyText.value.trim()
  if (!openid || !content || sending.value) return
  sending.value = true
  detailError.value = ''
  notice.value = ''
  try {
    await api<MessageRow>('/api/admin/wechat-oa/reply', {
      method: 'POST',
      body: JSON.stringify({ openid, content })
    })
    replyText.value = ''
    notice.value = '回复已发送'
    await loadDetail(openid)
  } catch (err) {
    if (err instanceof AdminAuthError) {
      emit('logout')
      return
    }
    detailError.value = err instanceof Error ? err.message : '发送失败'
  } finally {
    sending.value = false
  }
}

function resetFilters() {
  query.value = ''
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
    <h2>服务号客服消息</h2>
    <p class="muted">
      用户在公众号里的留言会出现在这里；回复通过微信客服消息接口发送，用户最后一次留言起 48 小时内可回复。
      <template v-if="unreadTotal > 0">当前有 {{ unreadTotal }} 条未读留言。</template>
    </p>
    <form class="filters" @submit.prevent="load(true)">
      <label>搜索
        <input v-model="query" placeholder="openid / 留言内容 / 用户账号 / 昵称 / 手机号" />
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
            <th>最近消息</th>
            <th>用户</th>
            <th>最后一条消息</th>
            <th>未读</th>
            <th>关注状态</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in items"
            :key="row.openid"
            class="clickable-row"
            :class="{ selected: selected?.openid === row.openid }"
            @click="pickRow(row)"
          >
            <td>{{ when(row.lastMessageAt) }}</td>
            <td>
              <template v-if="row.linkedUser">
                <strong>{{ row.linkedUser.displayName }}</strong>
                <span class="muted small">
                  {{ row.linkedUser.username }}<template v-if="row.linkedUser.phone"> · {{ row.linkedUser.phone }}</template>
                </span>
              </template>
              <span v-else class="muted">未绑定站内账号</span>
              <span class="muted small"><code>{{ shortOpenid(row.openid) }}</code></span>
            </td>
            <td class="ua-cell">
              <template v-if="row.lastMessage">
                <span class="tag" :class="row.lastMessage.direction === 'out' ? 'ok' : ''">
                  {{ row.lastMessage.direction === 'out' ? '后台回复' : msgTypeLabel(row.lastMessage.msgType) }}
                </span>
                {{ preview(row.lastMessage.content) }}
              </template>
              <span v-else class="muted">—</span>
            </td>
            <td>
              <span v-if="row.unreadCount > 0" class="tag danger">{{ row.unreadCount }} 条未读</span>
              <span v-else class="muted">0</span>
            </td>
            <td>
              <span class="tag" :class="row.subscribed ? 'ok' : 'warn'">{{ row.subscribed ? '已关注' : '已取消关注' }}</span>
              <span v-if="row.scene" class="muted small">来源：{{ row.scene }}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else-if="!loading" class="muted">还没有公众号留言</p>

    <div class="pager">
      <button class="ghost" type="button" :disabled="page <= 1 || loading" @click="goPage(page - 1)">上一页</button>
      <span class="muted">第 {{ page }} / {{ totalPages() }} 页 · 共 {{ total }} 个会话</span>
      <button class="ghost" type="button" :disabled="page >= totalPages() || loading" @click="goPage(page + 1)">下一页</button>
    </div>
  </section>

  <section v-if="selected" ref="detailRef">
    <div class="detail-head">
      <div>
        <h2>会话详情</h2>
        <p class="muted">
          <template v-if="selected.linkedUser">
            {{ selected.linkedUser.displayName }}（{{ selected.linkedUser.username }}）
            <template v-if="selected.linkedUser.phone"> · {{ selected.linkedUser.phone }}</template>
            ·
          </template>
          <template v-else>未绑定站内账号 · </template>
          openid {{ selected.openid }}
        </p>
      </div>
      <div class="actions">
        <button class="ghost" type="button" :disabled="detailLoading" @click="refreshDetail">
          {{ detailLoading ? '刷新中…' : '刷新会话' }}
        </button>
        <button class="ghost" type="button" @click="selected = null; detail = null">关闭详情</button>
      </div>
    </div>
    <p class="error">{{ detailError }}</p>
    <p v-if="notice" class="notice">{{ notice }}</p>

    <div v-if="detail" class="info-grid">
      <div>
        <span>关注状态</span>
        <strong>
          <span class="tag" :class="(detail.follower?.subscribed ?? true) ? 'ok' : 'warn'">
            {{ (detail.follower?.subscribed ?? true) ? '已关注' : '已取消关注' }}
          </span>
        </strong>
      </div>
      <div><span>最近互动</span><strong>{{ when(detail.lastInboundAt) }}</strong></div>
      <div><span>可回复截止</span><strong>{{ when(detail.replyWindowExpiresAt) }}</strong></div>
      <div><span>关注来源</span><strong>{{ detail.follower?.scene || '直接关注 / 未知' }}</strong></div>
      <div v-if="detail.user"><span>会员套餐</span><strong>{{ detail.user.plan }}</strong></div>
      <div v-if="detail.user">
        <span>账号类型</span>
        <strong>
          {{ detail.user.isGuest ? '游客账号' : '正常账号' }}<template v-if="detail.user.disabled">（已禁用）</template>
        </strong>
      </div>
    </div>

    <h3>消息记录</h3>
    <p v-if="detailLoading && !detail" class="muted">加载中…</p>
    <p v-else-if="detail && detail.messages.length === 0" class="muted">暂无消息</p>
    <div v-else-if="detail" class="thread">
      <div
        v-for="item in detail.messages"
        :key="item.id"
        class="thread-line"
        :class="item.direction === 'out' ? 'is-out' : item.msgType === 'event' ? 'is-event' : 'is-in'"
      >
        <div class="thread-meta">
          <span>{{ item.direction === 'out' ? '后台回复' : item.msgType === 'event' ? '系统事件' : '用户' }}</span>
          <span>{{ when(item.createdAt) }}</span>
        </div>
        <div class="thread-content">{{ item.content || '（空）' }}</div>
      </div>
    </div>

    <h3>回复用户</h3>
    <p v-if="!canReply" class="muted">当前角色只能查看会话，回复需要超级管理员 / 运营 / 客服角色。</p>
    <template v-else>
      <p v-if="detail && !detail.canReply" class="muted">
        用户最近 48 小时内没有互动，微信不允许主动发送消息；等用户再次留言后再回复。
      </p>
      <label>回复内容
        <textarea
          v-model="replyText"
          maxlength="1000"
          placeholder="输入回复内容（最多 1000 字）；会通过微信客服消息发送给用户"
        />
      </label>
      <div class="actions">
        <button type="button" :disabled="sending || !replyText.trim() || !detail?.canReply" @click="sendReply">
          {{ sending ? '发送中…' : '发送回复' }}
        </button>
        <span class="muted small">{{ replyText.trim().length }}/1000</span>
      </div>
    </template>
  </section>
</template>

<style scoped>
.thread { display: flex; flex-direction: column; gap: 0.5rem; margin-top: 0.4rem; }
.thread-line { padding: 0.5rem 0.7rem; border-radius: 10px; max-width: 85%; }
.thread-line.is-in { background: #eef4ff; align-self: flex-start; }
.thread-line.is-out { background: #e4f5ec; align-self: flex-end; }
.thread-line.is-event { background: #f6f7f9; align-self: center; max-width: 100%; color: #5c6b7a; font-size: 0.86rem; }
.thread-meta { display: flex; justify-content: space-between; gap: 0.75rem; color: #5c6b7a; font-size: 0.78rem; }
.thread-content { white-space: pre-wrap; overflow-wrap: anywhere; margin-top: 0.15rem; }
</style>
