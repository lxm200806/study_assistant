<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { AdminAuthError, api } from './api'

const emit = defineEmits<{ logout: [] }>()

type PriceRow = { members: number; yuan: number }
type PackageRow = { quantity: number; yuan: number }
type SettingsResponse = {
  classDailyZhidou: number
  classDefaultCapacity: number
  classDefaultGroupQuota: number
  classCapacityPrices: Array<{ members: number; priceCents: number }>
  classVipCodePackages: {
    month: Array<{ quantity: number; priceCents: number }>
    year: Array<{ quantity: number; priceCents: number }>
  }
}

const dailyZhidou = ref(200)
const defaultCapacity = ref(10)
const defaultGroupQuota = ref(1)
const priceRows = ref<PriceRow[]>([])
const vipMonthRows = ref<PackageRow[]>([])
const vipYearRows = ref<PackageRow[]>([])
const error = ref('')
const notice = ref('')
const busy = ref(false)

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
}

async function loadSettings() {
  error.value = ''
  try {
    const data = await api<SettingsResponse>('/api/admin/settings')
    applySettings(data)
  } catch (err) {
    fail(err)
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
        }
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

onMounted(() => {
  void loadSettings()
})
</script>

<template>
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

  <div class="actions">
    <button type="button" :disabled="busy" @click="saveSettings">保存配置</button>
  </div>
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
</style>
