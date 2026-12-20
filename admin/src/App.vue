<script setup lang="ts">
import { ref } from 'vue'
import { setToken, token } from './api'
import Board from './Board.vue'
import Users from './Users.vue'
import Classes from './Classes.vue'
import Config from './Config.vue'

const signedIn = ref(Boolean(token()))
const page = ref<'board' | 'users' | 'classes' | 'config'>('board')
const username = ref('')
const password = ref('')
const code = ref('')
const needCode = ref(false)
const error = ref('')

async function login() {
  error.value = ''
  const payload: { username: string; password: string; code?: string } = {
    username: username.value.trim(),
    password: password.value
  }
  if (/^\d{6}$/.test(code.value.trim())) payload.code = code.value.trim()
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
  signedIn.value = true
  page.value = 'board'
}

function logout() {
  setToken(null)
  signedIn.value = false
}
</script>

<template>
  <main>
    <header class="top">
      <div>
        <h1>知语后台</h1>
        <p class="muted">机器状态、用户知豆和班级</p>
      </div>
      <nav v-if="signedIn">
        <button type="button" :class="{ on: page === 'board', ghost: page !== 'board' }" @click="page = 'board'">机器状态</button>
        <button type="button" :class="{ on: page === 'users', ghost: page !== 'users' }" @click="page = 'users'">用户</button>
        <button type="button" :class="{ on: page === 'classes', ghost: page !== 'classes' }" @click="page = 'classes'">班级</button>
        <button type="button" :class="{ on: page === 'config', ghost: page !== 'config' }" @click="page = 'config'">配置</button>
        <button class="ghost" type="button" @click="logout">退出</button>
      </nav>
    </header>

    <section v-if="!signedIn">
      <h2>管理员登录</h2>
      <form @submit.prevent="login">
        <label>账号 <input v-model="username" autocomplete="username" required /></label>
        <label>密码 <input v-model="password" type="password" autocomplete="current-password" required /></label>
        <label v-if="needCode">两步验证码 <input v-model="code" inputmode="numeric" maxlength="6" /></label>
        <p class="error">{{ error }}</p>
        <div class="actions"><button type="submit">登录</button></div>
      </form>
    </section>

    <Board v-else-if="page === 'board'" @logout="logout" />
    <Users v-else-if="page === 'users'" @logout="logout" />
    <Classes v-else-if="page === 'classes'" @logout="logout" />
    <Config v-else @logout="logout" />

  </main>
</template>
