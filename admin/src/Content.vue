<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { AdminAuthError, api } from './api'

const emit = defineEmits<{ logout: [] }>()

type FileStat = { exists: boolean; sizeBytes: number; updatedAt: string | null }
type DirStat = { exists: boolean; fileCount: number; updatedAt: string | null }

type AudioProfile = {
  id: string
  label: string
  backend: string
  accent: string
  gender: string
  voice: string
  directory: string
  wordIndex: FileStat
  examplesDir: DirStat
}

type ContentOverview = {
  generatedAt: string
  books: {
    total: number
    vocabularyMismatch: number
    runtimeManifest: FileStat
    sensesShards: DirStat
  }
  chinese: {
    published: number
    publishedActive: number
    drafts: number
    discarded: number
    byKind: Record<string, number>
    resources: number
  }
  audio: {
    enabled: boolean
    assetDir: string
    assetDirExists: boolean
    v1Dir: string
    v1DirExists: boolean
    profiles: AudioProfile[]
  }
}

type BookRow = {
  id: string
  code: string
  name: string
  level: string
  isFree: boolean
  wordCount: number
  syncedWordCount: number
  vocabularyMismatch: boolean
  contentHash: string
  createdAt: string
}

type BooksResponse = {
  runtime: { booksManifest: FileStat; sensesShards: DirStat }
  items: BookRow[]
}

type MissingSummaryRow = {
  bookCode: string
  bookName: string
  wordCount: number
  missingCount: number
  parseErrorCount: number
  issueCount: number
}

type MissingWord = {
  id: string
  word: string
  meaning: string
  englishMeaning: string | null
  phonetic: string | null
  issueType: string
}

type MissingWordsResponse = {
  bookCode: string
  bookName: string
  total: number
  page: number
  limit: number
  words: MissingWord[]
}

const overview = ref<ContentOverview | null>(null)
const books = ref<BookRow[]>([])
const bookRuntime = ref<BooksResponse['runtime'] | null>(null)
const missingSummary = ref<MissingSummaryRow[]>([])
const bookQuery = ref('')
const loading = ref(false)
const error = ref('')

const missingBook = ref('')
const missingIssue = ref('')
const missingPage = ref(1)
const missingTotal = ref(0)
const missingRows = ref<MissingWord[]>([])
const missingLoading = ref(false)
const missingTitle = ref('')

const filteredBooks = computed(() => {
  const q = bookQuery.value.trim().toLowerCase()
  if (!q) return books.value
  return books.value.filter(
    row => row.code.toLowerCase().includes(q) || row.name.toLowerCase().includes(q)
  )
})

const missingTotalPages = computed(() => Math.max(1, Math.ceil(missingTotal.value / 50)))

function when(value?: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

function sizeText(bytes?: number) {
  const value = Number(bytes || 0)
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(2)} MB`
  if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${value} B`
}

function fileStatText(stat?: FileStat) {
  if (!stat?.exists) return '不存在'
  return `${sizeText(stat.sizeBytes)} · ${when(stat.updatedAt)}`
}

function dirStatText(stat?: DirStat) {
  if (!stat?.exists) return '不存在'
  return `${stat.fileCount} 个条目 · ${when(stat.updatedAt)}`
}

function fail(err: unknown) {
  if (err instanceof AdminAuthError) {
    emit('logout')
    return
  }
  error.value = err instanceof Error ? err.message : '请求失败'
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const [ov, bookData, summary] = await Promise.all([
      api<ContentOverview>('/api/admin/content/overview'),
      api<BooksResponse>('/api/admin/content/books'),
      api<MissingSummaryRow[]>('/api/admin/vocabulary/missing/summary')
    ])
    overview.value = ov
    books.value = bookData.items || []
    bookRuntime.value = bookData.runtime
    missingSummary.value = summary
  } catch (err) {
    fail(err)
  } finally {
    loading.value = false
  }
}

async function loadMissingBook(bookCode: string, issueType = '', page = 1) {
  if (!bookCode) return
  missingBook.value = bookCode
  missingIssue.value = issueType
  missingPage.value = page
  missingLoading.value = true
  error.value = ''
  try {
    const params = new URLSearchParams()
    params.set('bookCode', bookCode)
    params.set('page', String(page))
    params.set('limit', '50')
    if (issueType) params.set('issueType', issueType)
    const data = await api<MissingWordsResponse>(`/api/admin/vocabulary/missing?${params.toString()}`)
    missingRows.value = data.words || []
    missingTotal.value = data.total || 0
    missingTitle.value = `${data.bookName || data.bookCode}（${data.bookCode}）`
    if (page > 1) {
      document.getElementById('missing-words-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  } catch (err) {
    fail(err)
  } finally {
    missingLoading.value = false
  }
}

function issueText(type: string) {
  if (type === 'missing_cn') return '缺少中文释义'
  if (type === 'parse_error') return '释义解析异常'
  return type || '—'
}

onMounted(() => {
  void load()
})
</script>

<template>
  <section>
    <div class="section-head">
      <div>
        <h2>内容与资产运维</h2>
        <p v-if="overview" class="muted">统计生成于 {{ when(overview.generatedAt) }}</p>
      </div>
      <div class="actions">
        <button type="button" class="ghost" :disabled="loading" @click="load">
          {{ loading ? '加载中…' : '刷新全部' }}
        </button>
      </div>
    </div>
    <p class="error">{{ error }}</p>

    <template v-if="overview">
      <h3>概览</h3>
      <div class="kpi-grid">
        <div class="kpi-card">
          <span>词书总数</span><strong>{{ overview.books.total }}</strong>
          <small :class="overview.books.vocabularyMismatch > 0 ? 'down' : 'ok'">
            词数不一致 {{ overview.books.vocabularyMismatch }} 本
          </small>
        </div>
        <div class="kpi-card">
          <span>已发布中文题卡</span><strong>{{ overview.chinese.published }}</strong>
          <small>启用中 {{ overview.chinese.publishedActive }} · 草稿 {{ overview.chinese.drafts }} · 已丢弃 {{ overview.chinese.discarded }}</small>
        </div>
        <div class="kpi-card">
          <span>中文资源包</span><strong>{{ overview.chinese.resources }}</strong>
          <small>按 kind：{{ Object.entries(overview.chinese.byKind).map(([k, n]) => `${k} ${n}`).join('，') || '无' }}</small>
        </div>
        <div class="kpi-card">
          <span>TTS 静态资源</span>
          <strong :class="overview.audio.enabled ? 'ok' : ''">{{ overview.audio.enabled ? '已启用' : '未启用静态资源' }}</strong>
          <small>资源目录：{{ overview.audio.assetDirExists ? '存在' : '不存在' }} · v1：{{ overview.audio.v1DirExists ? '存在' : '不存在' }}</small>
        </div>
      </div>

      <h3>英文词书运行时</h3>
      <div class="info-grid">
        <div><span>词书 manifest</span><strong>{{ fileStatText(bookRuntime?.booksManifest || overview.books.runtimeManifest) }}</strong></div>
        <div><span>词典分片目录</span><strong>{{ dirStatText(bookRuntime?.sensesShards || overview.books.sensesShards) }}</strong></div>
        <div><span>静态音频目录</span><code>{{ overview.audio.assetDir }}</code></div>
        <div><span>音频 v1 目录</span><code>{{ overview.audio.v1Dir }}</code></div>
      </div>

      <h3>TTS 音频资产（{{ overview.audio.profiles.length }} 个音色配置）</h3>
      <p v-if="!overview.audio.profiles.length" class="muted">没有配置音色</p>
      <div v-else class="table-wrap">
        <table class="data-table compact">
          <thead>
            <tr>
              <th>配置</th>
              <th>后端 / 音色</th>
              <th>口音 / 性别</th>
              <th>word-index.json</th>
              <th>examples-index</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="profile in overview.audio.profiles" :key="profile.id">
              <td>
                <strong>{{ profile.label }}</strong>
                <span class="muted small"><code>{{ profile.id }}</code></span>
              </td>
              <td>{{ profile.backend }} / {{ profile.voice }}</td>
              <td>{{ profile.accent }} · {{ profile.gender }}</td>
              <td>
                <span class="tag" :class="profile.wordIndex.exists ? 'ok' : 'danger'">
                  {{ profile.wordIndex.exists ? '存在' : '缺失' }}
                </span>
                <span class="muted small">{{ fileStatText(profile.wordIndex) }}</span>
              </td>
              <td>
                <span class="tag" :class="profile.examplesDir.exists ? 'ok' : 'danger'">
                  {{ profile.examplesDir.exists ? '存在' : '缺失' }}
                </span>
                <span class="muted small">{{ dirStatText(profile.examplesDir) }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>

  <section>
    <div class="section-head">
      <h2>词书同步状态（{{ books.length }} 本）</h2>
      <label style="margin: 0; min-width: 14rem">
        <input v-model="bookQuery" placeholder="筛选词书编码 / 名称" />
      </label>
    </div>
    <div v-if="filteredBooks.length" class="table-wrap">
      <table class="data-table compact">
        <thead>
          <tr>
            <th>词书</th>
            <th>级别</th>
            <th>免费</th>
            <th>词数</th>
            <th>已同步词汇</th>
            <th>同步状态</th>
            <th>内容哈希</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in filteredBooks" :key="row.id">
            <td>
              <strong>{{ row.name }}</strong>
              <span class="muted small"><code>{{ row.code }}</code></span>
            </td>
            <td>{{ row.level }}</td>
            <td>{{ row.isFree ? '是' : '否' }}</td>
            <td>{{ row.wordCount }}</td>
            <td>{{ row.syncedWordCount }}</td>
            <td>
              <span class="tag" :class="row.vocabularyMismatch ? 'danger' : 'ok'">
                {{ row.vocabularyMismatch ? '词数不一致' : '已同步' }}
              </span>
            </td>
            <td><code>{{ row.contentHash ? row.contentHash.slice(0, 12) : '—' }}</code></td>
            <td>
              <button type="button" class="ghost" @click="loadMissingBook(row.code, '', 1)">查看缺词</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else-if="!loading" class="muted">没有匹配的词书</p>
  </section>

  <section>
    <h2>缺词统计</h2>
    <p class="muted">来自已同步词书的释义缺失 / 解析异常审计（对应 <code>npm run test:vocabulary</code> 的同一口径）。</p>
    <div v-if="missingSummary.length" class="table-wrap">
      <table class="data-table compact">
        <thead>
          <tr>
            <th>词书</th>
            <th>词数</th>
            <th>缺少中文释义</th>
            <th>解析异常</th>
            <th>问题合计</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in missingSummary" :key="row.bookCode">
            <td>
              <strong>{{ row.bookName }}</strong>
              <span class="muted small"><code>{{ row.bookCode }}</code></span>
            </td>
            <td>{{ row.wordCount }}</td>
            <td :class="{ down: row.missingCount > 0 }">{{ row.missingCount }}</td>
            <td :class="{ down: row.parseErrorCount > 0 }">{{ row.parseErrorCount }}</td>
            <td>
              <span class="tag" :class="row.issueCount > 0 ? 'warn' : 'ok'">{{ row.issueCount }}</span>
            </td>
            <td>
              <button
                type="button"
                class="ghost"
                :disabled="row.issueCount === 0"
                @click="loadMissingBook(row.bookCode, '', 1)"
              >查看明细</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="muted">{{ loading ? '加载中…' : '暂无缺词统计' }}</p>
  </section>

  <section v-if="missingBook" id="missing-words-detail">
    <div class="section-head">
      <div>
        <h2>缺词明细：{{ missingTitle }}</h2>
        <p class="muted">共 {{ missingTotal }} 条问题词汇</p>
      </div>
      <div class="actions">
        <select v-model="missingIssue" style="width: 10rem" @change="loadMissingBook(missingBook, missingIssue, 1)">
          <option value="">全部问题</option>
          <option value="missing_cn">缺少中文释义</option>
          <option value="parse_error">释义解析异常</option>
        </select>
        <button type="button" class="ghost" @click="missingBook = ''">关闭</button>
      </div>
    </div>
    <p v-if="missingLoading" class="muted">加载中…</p>
    <template v-else>
      <p v-if="!missingRows.length" class="muted">没有符合条件的词汇</p>
      <div v-else class="table-wrap">
        <table class="data-table compact">
          <thead>
            <tr><th>单词</th><th>音标</th><th>问题类型</th><th>释义</th><th>英文释义</th></tr>
          </thead>
          <tbody>
            <tr v-for="word in missingRows" :key="word.id">
              <td><strong>{{ word.word }}</strong></td>
              <td>{{ word.phonetic || '—' }}</td>
              <td><span class="tag warn">{{ issueText(word.issueType) }}</span></td>
              <td>{{ word.meaning || '—' }}</td>
              <td>{{ word.englishMeaning || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="pager">
        <button
          class="ghost"
          type="button"
          :disabled="missingPage <= 1 || missingLoading"
          @click="loadMissingBook(missingBook, missingIssue, missingPage - 1)"
        >上一页</button>
        <span class="muted">第 {{ missingPage }} / {{ missingTotalPages }} 页</span>
        <button
          class="ghost"
          type="button"
          :disabled="missingPage >= missingTotalPages || missingLoading"
          @click="loadMissingBook(missingBook, missingIssue, missingPage + 1)"
        >下一页</button>
      </div>
    </template>
  </section>
</template>
