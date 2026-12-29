<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { AdminAuthError, api, setStoredRole, setToken, token } from './api'
import { normalizeRole, roleLabel, type AdminRole } from './roles'
import Dashboard from './Dashboard.vue'
import Board from './Board.vue'
import Users from './Users.vue'
import Orders from './Orders.vue'
import Finance from './Finance.vue'
import Operations from './Operations.vue'
import Content from './Content.vue'
import Audit from './Audit.vue'
import Feedback from './Feedback.vue'
import WechatService from './WechatService.vue'
import Classes from './Classes.vue'
import Config from './Config.vue'
import Bot from './Bot.vue'

type Page =
  | 'dashboard'
  | 'board'
  | 'users'
  | 'orders'
  | 'finance'
  | 'operations'
  | 'content'
  | 'audit'
  | 'feedback'
  | 'wechat'
  | 'classes'
  | 'config'
  | 'bot'

type AdminMe = {
  id: string
  username: string
  displayName: string
  adminRole: string
  isSuperAdmin: boolean
  twoFactorEnabled: boolean
}

const checking = ref(Boolean(token()))
const signedIn = ref(false)
const page = ref<Page>('dashboard')
const adminRole = ref<AdminRole>('support')
const adminName = ref('')
const username = ref('')
const password = ref('')
const code = ref('')
const needCode = ref(false)
const error = ref('')

const navItems: Array<{ key: Page; label: string }> = [
  { key: 'dashboard', label: '经营看板' },
  { key: 'users', label: '用户' },
  { key: 'orders', label: '订单' },
  { key: 'finance', label: '财务对账' },
  { key: 'operations', label: '权益运营' },
  { key: 'content', label: '内容资产' },
  { key: 'audit', label: '审计日志' },
  { key: 'feedback', label: '反馈工单' },
  { key: 'wechat', label: '客服消息' },
  { key: 'classes', label: '班级' },
  { key: 'config', label: '配置' },
  { key: 'bot', label: '学习机器人' },
  { key: 'board', label: '机器状态' }
]

async function loadMe(): Promise<boolean> {
  try {
    const me = await api<AdminMe>('/api/admin/me')
    adminRole.value = normalizeRole(me.adminRole)
    setStoredRole(adminRole.value)
    adminName.value = me.displayName || me.username
    return true
  } catch (err) {
    setToken(null)
    setStoredRole(null)
    if (err instanceof AdminAuthError) {
      error.value = '登录已失效，请重新登录'
    } else {
      error.value = err instanceof Error ? err.message : '登录失败'
    }
    return false
  }
}

async function login() {
  error.value = ''
  const payload: { username: string; password: string; code?: string } = {
    username: username.value.trim(),
    password: password.value
  }
  if (/^\d{6}$/.test(code.value.trim())) payload.code = code.value.trim()
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      const message = body.error === 'Invalid credentials' ? '账号或密码不正确' : body.error || '登录失败'
      if (String(message).includes('两步验证')) needCode.value = true
      error.value = message
      return
    }
    if (!body.user?.isAdmin) {
      error.value = '需要管理员账号'
      return
    }
    setToken(body.accessToken)
    password.value = ''
    const ok = await loadMe()
    if (!ok) return
    signedIn.value = true
    page.value = 'dashboard'
  } catch (err) {
    error.value = err instanceof Error ? err.message : '登录失败'
  }
}

function logout() {
  setToken(null)
  setStoredRole(null)
  adminName.value = ''
  page.value = 'dashboard'
  signedIn.value = false
}

onMounted(async () => {
  if (!token()) {
    checking.value = false
    return
  }
  const ok = await loadMe()
  signedIn.value = ok
  checking.value = false
})
</script>

<template>
  <main>
    <header class="top">
      <div>
        <h1>知语后台</h1>
        <p v-if="signedIn" class="muted">
          {{ adminName || '管理员' }} · {{ roleLabel(adminRole) }}
        </p>
        <p v-else class="muted">经营看板、用户、订单、财务、运营与内容运维</p>
      </div>
      <nav v-if="signedIn">
        <button
          v-for="item in navItems"
          :key="item.key"
          type="button"
          :class="{ on: page === item.key, ghost: page !== item.key }"
          @click="page = item.key"
        >{{ item.label }}</button>
        <button class="ghost" type="button" @click="logout">退出</button>
      </nav>
    </header>

    <section v-if="checking">
      <p class="muted">正在检查登录状态…</p>
    </section>

    <section v-else-if="!signedIn">
      <h2>管理员登录</h2>
      <form @submit.prevent="login">
        <label>账号 <input v-model="username" autocomplete="username" required /></label>
        <label>密码 <input v-model="password" type="password" autocomplete="current-password" required /></label>
        <label v-if="needCode">两步验证码 <input v-model="code" inputmode="numeric" maxlength="6" /></label>
        <p class="error">{{ error }}</p>
        <div class="actions"><button type="submit">登录</button></div>
      </form>
    </section>

    <Dashboard v-else-if="page === 'dashboard'" @logout="logout" />
    <Board v-else-if="page === 'board'" @logout="logout" />
    <Users v-else-if="page === 'users'" :role="adminRole" @logout="logout" />
    <Orders v-else-if="page === 'orders'" :role="adminRole" @logout="logout" />
    <Finance v-else-if="page === 'finance'" :role="adminRole" @logout="logout" />
    <Operations v-else-if="page === 'operations'" :role="adminRole" @logout="logout" />
    <Content v-else-if="page === 'content'" @logout="logout" />
    <Audit v-else-if="page === 'audit'" @logout="logout" />
    <Feedback v-else-if="page === 'feedback'" :role="adminRole" @logout="logout" />
    <WechatService v-else-if="page === 'wechat'" :role="adminRole" @logout="logout" />
    <Classes v-else-if="page === 'classes'" @logout="logout" />
    <Config v-else-if="page === 'config'" :role="adminRole" @logout="logout" />
    <Bot v-else-if="page === 'bot'" :role="adminRole" @logout="logout" />

    <footer class="site-icp">
      <span>天津沐兮科技有限公司 · muxizhiyu.cn · </span>
      <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">津ICP备2026020787号-1</a>
    </footer>
  </main>
</template>
