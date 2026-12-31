<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { AdminAuthError, api } from './api'
import { canManageOperations, isSuperAdmin, normalizeRole, type AdminRole } from './roles'

const props = defineProps<{ role?: AdminRole }>()
const emit = defineEmits<{ logout: [] }>()

type PriceRow = { members: number; yuan: number }
type PackageRow = { quantity: number; yuan: number }
type SettingsResponse = {
  classDailyZhidou: number
  classDefaultCapacity: number
  classDefaultGroupQuota: number
  englishDailyNewWordTarget: number
  classCapacityPrices: Array<{ members: number; priceCents: number }>
  classVipCodePackages: {
    month: Array<{ quantity: number; priceCents: number }>
    year: Array<{ quantity: number; priceCents: number }>
  }
  announcement?: string
  featureFlags?: Record<string, boolean>
}

const knownFlags: Array<{ key: string; label: string; desc: string }> = [
  { key: 'chat', label: 'AI 对话', desc: '关闭后 /api/chat 返回 FEATURE_DISABLED' },
  { key: 'speech', label: '口语 / 语音评测', desc: '关闭后 /api/speech 返回 FEATURE_DISABLED' },
  { key: 'wechat_login', label: '微信登录', desc: '关闭后微信网页 / 公众号 / 小程序登录入口不可用' },
  { key: 'wechat_pay', label: '微信支付', desc: '关闭后创建微信支付请求返回 FEATURE_DISABLED' }
]

const dailyZhidou = ref(200)
const defaultCapacity = ref(10)
const defaultGroupQuota = ref(1)
const dailyNewWordTarget = ref(30)
const priceRows = ref<PriceRow[]>([])
const vipMonthRows = ref<PackageRow[]>([])
const vipYearRows = ref<PackageRow[]>([])
const announcement = ref('')
const featureFlags = ref<Record<string, boolean>>({})
const newFlagKey = ref('')
const error = ref('')
const loadError = ref('')
const notice = ref('')
const busy = ref(false)
const alertBusy = ref(false)
const alertResult = ref('')

const twoFactorEnabled = ref(false)
const twoFactorBusy = ref(false)
const twoFactorError = ref('')
const twoFactorNotice = ref('')
const setupSecret = ref('')
const setupOtpauth = ref('')
const setupQr = ref('')
const enableCode = ref('')
const disablePassword = ref('')

const role = computed(() => normalizeRole(props.role))
const canEdit = computed(() => canManageOperations(role.value))
const canTestAlert = computed(() => isSuperAdmin(role.value))

const flagItems = computed(() => {
  const items = knownFlags.map(item => ({ ...item }))
  for (const key of Object.keys(featureFlags.value)) {
    if (!items.some(item => item.key === key)) {
      items.push({ key, label: key, desc: '自定义开关' })
    }
  }
  return items
})

function fail(err: unknown) {
  if (err instanceof AdminAuthError) {
    emit('logout')
    return
  }
  error.value = err instanceof Error ? err.message : '请求失败'
}

function applySettings(data: SettingsResponse) {
  dailyZhidou.value = data.classDailyZhidou
  defaultCapacity.value = data.classDefaultCapacity
  defaultGroupQuota.value = data.classDefaultGroupQuota ?? 1
  dailyNewWordTarget.value = data.englishDailyNewWordTarget ?? 30
  priceRows.value = (data.classCapacityPrices || []).map(item => ({
    members: item.members,
    yuan: item.priceCents / 100
  }))
  vipMonthRows.value = (data.classVipCodePackages?.month || []).map(item => ({
    quantity: item.quantity,
    yuan: item.priceCents / 100
  }))
  vipYearRows.value = (data.classVipCodePackages?.year || []).map(item => ({
    quantity: item.quantity,
    yuan: item.priceCents / 100
  }))
  announcement.value = data.announcement || ''
  featureFlags.value = { ...(data.featureFlags || {}) }
}

function addFlag() {
  const key = newFlagKey.value.trim()
  if (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,39}$/.test(key)) {
    error.value = '开关 key 只能包含字母、数字、下划线、点和短横线，且以字母开头'
    return
  }
  featureFlags.value = { ...featureFlags.value, [key]: true }
  newFlagKey.value = ''
  error.value = ''
}

async function loadTwoFactorStatus() {
  try {
    const data = await api<{ isAdmin: boolean; enabled: boolean }>('/api/auth/2fa/status')
    twoFactorEnabled.value = Boolean(data.enabled)
  } catch (err) {
    if (err instanceof AdminAuthError) {
      emit('logout')
      return
    }
    twoFactorError.value = err instanceof Error ? err.message : '加载两步验证状态失败'
  }
}

async function setupTwoFactor() {
  if (twoFactorBusy.value) return
  twoFactorBusy.value = true
  twoFactorError.value = ''
  twoFactorNotice.value = ''
  try {
    const data = await api<{ secret: string; otpauth: string; qrCodeDataUrl?: string }>(
      '/api/auth/2fa/setup',
      { method: 'POST' }
    )
    setupSecret.value = data.secret
    setupOtpauth.value = data.otpauth
    setupQr.value = data.qrCodeDataUrl || ''
  } catch (err) {
    if (err instanceof AdminAuthError) {
      emit('logout')
      return
    }
    twoFactorError.value = err instanceof Error ? err.message : '生成密钥失败'
  } finally {
    twoFactorBusy.value = false
  }
}

function cancelTwoFactorSetup() {
  setupSecret.value = ''
  setupOtpauth.value = ''
  setupQr.value = ''
  enableCode.value = ''
}

async function enableTwoFactor() {
  if (twoFactorBusy.value) return
  const code = enableCode.value.trim()
  if (!/^\d{6}$/.test(code)) {
    twoFactorError.value = '请输入 6 位验证码'
    return
  }
  twoFactorBusy.value = true
  twoFactorError.value = ''
  try {
    await api('/api/auth/2fa/enable', { method: 'POST', body: JSON.stringify({ code }) })
    twoFactorEnabled.value = true
    setupSecret.value = ''
    setupOtpauth.value = ''
    setupQr.value = ''
    enableCode.value = ''
    twoFactorNotice.value = '两步验证已开启，之后登录与财务/高危操作需要输入验证码'
  } catch (err) {
    if (err instanceof AdminAuthError) {
      emit('logout')
      return
    }
    twoFactorError.value = err instanceof Error ? err.message : '开启失败'
  } finally {
    twoFactorBusy.value = false
  }
}

async function disableTwoFactor() {
  if (twoFactorBusy.value) return
  if (!disablePassword.value) {
    twoFactorError.value = '请输入管理员密码'
    return
  }
  twoFactorBusy.value = true
  twoFactorError.value = ''
  twoFactorNotice.value = ''
  try {
    await api('/api/auth/2fa/disable', {
      method: 'POST',
      body: JSON.stringify({ password: disablePassword.value })
    })
    twoFactorEnabled.value = false
    disablePassword.value = ''
    twoFactorNotice.value = '两步验证已关闭'
  } catch (err) {
    if (err instanceof AdminAuthError) {
      emit('logout')
      return
    }
    twoFactorError.value = err instanceof Error ? err.message : '关闭失败'
  } finally {
    twoFactorBusy.value = false
  }
}

async function loadSettings() {
  error.value = ''
  loadError.value = ''
  try {
    const data = await api<SettingsResponse>('/api/admin/settings')
    applySettings(data)
  } catch (err) {
    if (err instanceof AdminAuthError) {
      emit('logout')
      return
    }
    loadError.value = err instanceof Error ? err.message : '加载配置失败'
  }
}

function addPackageRow(rows: PackageRow[]) {
  const last = rows[rows.length - 1]
  const next = last ? Number(last.quantity) + 10 : 10
  rows.push({ quantity: next, yuan: 0 })
}

function removePackageRow(rows: PackageRow[], index: number) {
  if (rows.length <= 1) return
  rows.splice(index, 1)
}

function validatePackages(rows: PackageRow[], label: string): string {
  if (rows.length === 0) return `${label}至少需要一个团购包`
  const seen = new Set<number>()
  for (const row of rows) {
    const quantity = Math.trunc(Number(row.quantity))
    const yuan = Number(row.yuan)
    if (!Number.isFinite(quantity) || quantity < 2 || quantity > 1000) {
      return `${label}人数需在 2-1000 之间`
    }
    if (seen.has(quantity)) return `${label}人数不能重复`
    seen.add(quantity)
    if (!Number.isFinite(yuan) || yuan <= 0) return `${label}价格必须大于 0`
  }
  return ''
}

async function saveSettings() {
  error.value = ''
  notice.value = ''
  const monthError = validatePackages(vipMonthRows.value, '月卡团购包')
  if (monthError) {
    error.value = monthError
    return
  }
  const yearError = validatePackages(vipYearRows.value, '年卡团购包')
  if (yearError) {
    error.value = yearError
    return
  }
  busy.value = true
  try {
    const data = await api<SettingsResponse>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({
        classDailyZhidou: Number(dailyZhidou.value),
        classDefaultCapacity: Number(defaultCapacity.value),
        classDefaultGroupQuota: Number(defaultGroupQuota.value),
        englishDailyNewWordTarget: Number(dailyNewWordTarget.value),
        classCapacityPrices: priceRows.value.map(row => ({
          members: Number(row.members),
          priceCents: Math.round(Number(row.yuan) * 100)
        })),
        classVipCodePackages: {
          month: vipMonthRows.value.map(row => ({
            quantity: Math.trunc(Number(row.quantity)),
            priceCents: Math.round(Number(row.yuan) * 100)
          })),
          year: vipYearRows.value.map(row => ({
            quantity: Math.trunc(Number(row.quantity)),
            priceCents: Math.round(Number(row.yuan) * 100)
          }))
        },
        announcement: announcement.value.trim(),
        featureFlags: featureFlags.value
      })
    })
    applySettings(data)
    notice.value = '配置已保存'
  } catch (err) {
    fail(err)
  } finally {
    busy.value = false
  }
}

async function testAlert() {
  if (alertBusy.value) return
  alertBusy.value = true
  error.value = ''
  alertResult.value = ''
  try {
    const data = await api<{ channels: Record<string, boolean>; sent: boolean }>('/api/admin/alerts/test', {
      method: 'POST'
    })
    const active = Object.entries(data.channels || {})
      .filter(([, ok]) => ok)
      .map(([name]) => name)
    alertResult.value = active.length
      ? `已发送到：${active.join('、')}`
      : '没有配置任何通知渠道（WECOM_WEBHOOK_URL / DINGTALK_WEBHOOK_URL / ADMIN_ALERT_WEBHOOK_URL）'
  } catch (err) {
    fail(err)
  } finally {
    alertBusy.value = false
  }
}

onMounted(() => {
  void loadSettings()
  void loadTwoFactorStatus()
})
</script>

<template>
  <p v-if="loadError" class="error">配置加载失败：{{ loadError }}。为避免覆盖现有配置，请刷新页面重试。</p>
  <section>
    <h2>班级基础设置</h2>
    <label>额外知豆（非会员班级成员每天在 50 基础上额外获得）
      <input v-model.number="dailyZhidou" type="number" min="0" step="1" />
    </label>
    <label>新建班级默认容量（人）
      <input v-model.number="defaultCapacity" type="number" min="0" step="1" />
    </label>
    <label>每位群主默认可创建班级数（默认 1；可在「用户」里给单个用户单独设置）
      <input v-model.number="defaultGroupQuota" type="number" min="0" max="100" step="1" />
    </label>
    <label>英语每日新词目标（个）
      <input v-model.number="dailyNewWordTarget" type="number" min="0" max="200" step="1" />
    </label>
  </section>

  <section>
    <h2>扩容价格（元）</h2>
    <p class="muted">扩容档位固定为 50/100/200/500/1000 人；后台生成的班级扩容码也只能按这些档位选人数。</p>
    <div v-for="row in priceRows" :key="row.members" class="row">
      <span>+{{ row.members }} 人</span>
      <input v-model.number="row.yuan" type="number" min="0.01" step="0.01" />
    </div>
  </section>

  <section>
    <h2>班级VIP团购包配置</h2>
    <p class="muted">
      班级VIP按月卡/年卡批量团购，不支持单人购买；人数（≥2）和总价（元）都可配置，App 购买页按这里的档位售卖。
      原价按普通VIP单价计算（月卡 9.9 元/人、年卡 99 元/人），购买页会同时显示原价、折扣（实付/原价）与实付价；
      默认档位为 10人 7折、30人 6折、50人 5折。普通VIP月卡 9.9 元是独立套餐，不在这里修改。
    </p>
    <h3>月卡团购包（30 天）</h3>
    <div v-for="(row, index) in vipMonthRows" :key="index" class="package-row">
      <input v-model.number="row.quantity" type="number" min="2" step="1" placeholder="人数" />
      <input v-model.number="row.yuan" type="number" min="0.01" step="0.01" placeholder="总价（元）" />
      <button type="button" class="ghost" :disabled="vipMonthRows.length <= 1" @click="removePackageRow(vipMonthRows, index)">删除</button>
    </div>
    <div class="actions">
      <button type="button" class="ghost" @click="addPackageRow(vipMonthRows)">加一档月卡团购包</button>
    </div>
    <h3>年卡团购包（365 天）</h3>
    <div v-for="(row, index) in vipYearRows" :key="index" class="package-row">
      <input v-model.number="row.quantity" type="number" min="2" step="1" placeholder="人数" />
      <input v-model.number="row.yuan" type="number" min="0.01" step="0.01" placeholder="总价（元）" />
      <button type="button" class="ghost" :disabled="vipYearRows.length <= 1" @click="removePackageRow(vipYearRows, index)">删除</button>
    </div>
    <div class="actions">
      <button type="button" class="ghost" @click="addPackageRow(vipYearRows)">加一档年卡团购包</button>
    </div>
  </section>

  <section>
    <h2>站点公告</h2>
    <p class="muted">公告会显示在 App「我的」页面顶部，留空表示不显示公告。</p>
    <label>公告内容（最多 500 字）
      <textarea v-model="announcement" maxlength="500" placeholder="例如：本周六 0:00-1:00 进行服务器维护" />
    </label>
  </section>

  <section>
    <h2>功能开关</h2>
    <p class="muted">保存后立即生效，并通过公开接口 <code>/api/public/site</code> 提供给客户端读取。</p>
    <div class="checkbox-grid">
      <label v-for="item in flagItems" :key="item.key">
        <input v-model="featureFlags[item.key]" type="checkbox" />
        <span>
          <strong>{{ item.label }}</strong>
          <span class="muted small"><code>{{ item.key }}</code> · {{ item.desc }}</span>
        </span>
      </label>
    </div>
    <div class="actions">
      <input v-model="newFlagKey" maxlength="40" placeholder="新增自定义开关 key" style="max-width: 16rem" />
      <button type="button" class="ghost" @click="addFlag">添加开关</button>
    </div>
  </section>

  <section>
    <h2>管理员两步验证（2FA）</h2>
    <p class="muted">
      开启后，管理员登录以及退款、合并账号等敏感操作需要输入 6 位动态验证码；建议财务与超级管理员开启。
    </p>
    <p>
      当前状态：
      <span class="tag" :class="twoFactorEnabled ? 'ok' : 'warn'">{{ twoFactorEnabled ? '已开启' : '未开启' }}</span>
    </p>
    <template v-if="!twoFactorEnabled">
      <template v-if="!setupSecret">
        <div class="actions">
          <button type="button" class="ghost" :disabled="twoFactorBusy" @click="setupTwoFactor">
            {{ twoFactorBusy ? '生成中…' : '生成 2FA 密钥' }}
          </button>
        </div>
      </template>
      <template v-else>
        <div class="summary-box twofa-setup">
          <template v-if="setupQr">
            <img :src="setupQr" alt="两步验证二维码" class="twofa-qr" />
            <p class="muted small">用手机验证器 App（如 Microsoft Authenticator、Google Authenticator）扫描二维码添加账号。</p>
          </template>
          <p v-else class="muted small">二维码生成失败，请手动输入下面的密钥。</p>
          <details class="detail-raw">
            <summary>手动输入密钥 / otpauth 链接</summary>
            <p>密钥：<code>{{ setupSecret }}</code></p>
            <p class="muted small" style="word-break: break-all"><code>{{ setupOtpauth }}</code></p>
          </details>
        </div>
        <div class="split-2">
          <label>验证器 6 位验证码
            <input v-model="enableCode" inputmode="numeric" maxlength="6" placeholder="输入验证码" />
          </label>
        </div>
        <div class="actions">
          <button type="button" :disabled="twoFactorBusy || enableCode.trim().length !== 6" @click="enableTwoFactor">
            {{ twoFactorBusy ? '启用中…' : '启用两步验证' }}
          </button>
          <button type="button" class="ghost" :disabled="twoFactorBusy" @click="cancelTwoFactorSetup">取消</button>
        </div>
      </template>
    </template>
    <template v-else>
      <label>关闭两步验证（需要输入当前管理员密码）
        <input v-model="disablePassword" type="password" autocomplete="current-password" placeholder="管理员密码" />
      </label>
      <div class="actions">
        <button type="button" class="danger" :disabled="twoFactorBusy || disablePassword.length === 0" @click="disableTwoFactor">
          {{ twoFactorBusy ? '关闭中…' : '关闭两步验证' }}
        </button>
      </div>
    </template>
    <p class="error">{{ twoFactorError }}</p>
    <p v-if="twoFactorNotice" class="notice">{{ twoFactorNotice }}</p>
  </section>

  <section>
    <h2>运营通知测试</h2>
    <p class="muted">新支付订单、退款成功/失败、微信回调失败、服务端 5xx、新用户反馈会推送到已配置的企业微信 / 钉钉 / 通用 Webhook。</p>
    <template v-if="canTestAlert">
      <div class="actions">
        <button type="button" class="ghost" :disabled="alertBusy" @click="testAlert">
          {{ alertBusy ? '发送中…' : '发送测试通知' }}
        </button>
      </div>
      <p v-if="alertResult" class="muted">{{ alertResult }}</p>
    </template>
    <p v-else class="muted small">仅超级管理员可以发送测试通知。</p>
  </section>

  <div v-if="canEdit" class="actions">
    <button type="button" :disabled="busy || Boolean(loadError)" @click="saveSettings">保存配置</button>
  </div>
  <p v-else class="muted">当前角色只读，保存配置需要超级管理员或运营角色。</p>
  <p v-if="notice" class="muted">{{ notice }}</p>
  <p class="error">{{ error }}</p>
</template>

<style scoped>
h3 {
  font-size: 0.95rem;
  margin: 0.9rem 0 0.3rem;
}
.package-row {
  display: grid;
  grid-template-columns: 1fr 1fr auto;
  gap: 0.5rem;
  margin-bottom: 0.45rem;
}
.twofa-setup {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}
.twofa-qr {
  width: 240px;
  height: 240px;
  max-width: 100%;
  display: block;
  margin: 0.3rem auto 0.4rem;
  padding: 0.35rem;
  background: #fff;
  border: 1px solid #e6edf3;
  border-radius: 10px;
}
.twofa-setup .detail-raw {
  width: 100%;
  text-align: left;
}
</style>
