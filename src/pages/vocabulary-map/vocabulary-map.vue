<template>
  <!-- Chinese coverage stays simple -->
  <view v-if="userStore.isChinese" class="atlas-page">
    <view class="atlas-shell">
      <text class="eyebrow">覆盖</text>
      <text class="display">全库覆盖</text>
      <text class="lede">同一成语可出现在多册，全局词条不重复。</text>
      <view class="desk-card">
        <text>词条 {{ chineseCoverage.entryCount || 0 }} · 卡片 {{ chineseCoverage.total || 0 }}</text>
        <text class="lede-sm">已组课 {{ chineseCoverage.inCourse || 0 }} · 学过 {{ chineseCoverage.studiedEntries || chineseCoverage.studied || 0 }}</text>
      </view>
      <view v-for="item in chineseCoverage.byEntryGrade || chineseCoverage.byGrade || []" :key="item.grade" class="desk-card">
        <text>{{ item.grade }} · 词条 {{ item.entries || item.total }} · 已组课 {{ item.in_course || 0 }}</text>
      </view>
    </view>
  </view>

  <!-- English mastery — word-by-word learning status -->
  <view v-else class="atlas-page">
    <view class="atlas-shell">
      <header class="atlas-head">
        <view class="atlas-head-copy">
          <text class="eyebrow">词汇 · {{ wordCountLabel }}</text>
          <view class="head-tools">
            <view class="scope-seg">
              <text :class="['seg', scope === 'book' ? 'is-on' : '']" @tap="switchScope('book')">本书</text>
              <text :class="['seg', scope === 'global' ? 'is-on' : '']" @tap="switchScope('global')">全局</text>
            </view>
            <view v-if="scope === 'book'" class="book-slot">
              <BookSwitcher compact :show-due="false" @change="onBookChange" />
            </view>
          </view>
        </view>
        <view class="search">
          <text class="search-ico">⌕</text>
          <input
            class="search-input"
            v-model="query"
            type="text"
            confirm-type="search"
            placeholder="搜索单词或中文释义"
            :adjust-position="false"
          />
          <text v-if="query" class="search-clear" @tap="query = ''">×</text>
        </view>
      </header>

      <view v-if="loading" class="state">加载中…</view>

      <template v-else-if="mapData">
        <view v-if="studentScore" class="score-hero">
          <view class="score-hero-main">
            <view class="score-hero-figure">
              <text class="score-hero-num">{{ studentScore.totalScore }}</text>
              <text class="score-hero-unit">分</text>
            </view>
            <view class="score-hero-copy">
              <text class="score-hero-title">单词综合能力</text>
              <text class="score-hero-sub">
                已学 {{ studentScore.practicedWords }} 词 · 掌握 {{ studentScore.masteredWords }} 词 · 今天练过 {{ studentScore.todayWords }} 词
              </text>
              <view class="score-bands">
                <text
                  v-for="b in bandChips"
                  :key="b.key"
                  :class="['band-chip', b.key]"
                >{{ b.label }} {{ studentScore.bands[b.key] }}</text>
              </view>
            </view>
          </view>
          <view class="score-hero-today">
            <text class="score-hero-today-label">今日分</text>
            <text class="score-hero-today-num">{{ studentScore.todayScore }}</text>
            <text class="score-hero-today-sub">按今天练过的词计算</text>
          </view>
        </view>

        <view class="filters">
          <view class="chips">
            <text
              :class="['chip-btn', !topic ? 'is-on' : '']"
              @tap="topic = ''"
            >所有主题</text>
            <text
              v-for="t in topicOptions"
              :key="t.key"
              :class="['chip-btn', topic === t.key ? 'is-on' : '']"
              @tap="topic = topic === t.key ? '' : t.key"
            >{{ t.label }}</text>
          </view>

          <view class="coverage" v-if="scopeSummary.total">
            <text class="coverage-title">{{ scopeSummary.title }}</text>
            <text>共 {{ scopeSummary.total }} 词</text>
            <text>认识掌握 {{ scopeSummary.recognize }}（{{ scopeSummary.recognizeRate }}%）</text>
            <text>会写掌握 {{ scopeSummary.write }}（{{ scopeSummary.writeRate }}%）</text>
            <text>两项都掌握 {{ scopeSummary.both }}（{{ scopeSummary.bothRate }}%）</text>
            <text>在学 {{ scopeSummary.learning }}</text>
            <text>未练 {{ scopeSummary.fresh }}</text>
            <text>平均掌握分 {{ scopeSummary.avgScore }} · 今日 {{ scopeSummary.todayScore }}</text>
          </view>

          <view class="chips score-chips">
            <text
              :class="['chip-btn', scoreBand === 'all' ? 'is-on' : '']"
              @tap="scoreBand = 'all'"
            >全部分数</text>
            <text
              v-for="b in bandChips"
              :key="`score-${b.key}`"
              :class="['chip-btn', scoreBand === b.key ? 'is-on' : '']"
              @tap="scoreBand = scoreBand === b.key ? 'all' : b.key"
            >{{ b.label }}</text>
          </view>

          <view class="filters-row">
            <view class="segmented">
              <text
                v-for="s in statusOptions"
                :key="s.key"
                :class="['seg-btn', status === s.key ? 'is-on' : '']"
                @tap="status = s.key"
              >{{ s.label }}</text>
            </view>
            <text class="result-count">{{ resultLabel }}</text>
          </view>
        </view>

        <WordMasteryList :words="pagedWords" @select="showWord" />

        <view v-if="pageCount > 1" class="pager">
          <text
            :class="['pager-btn', page <= 1 ? 'is-disabled' : '']"
            @tap="goPage(page - 1)"
          >上一页</text>
          <text class="pager-info">第 {{ page }} / {{ pageCount }} 页 · 每页 {{ PAGE_SIZE }} 词</text>
          <text
            :class="['pager-btn', page >= pageCount ? 'is-disabled' : '']"
            @tap="goPage(page + 1)"
          >下一页</text>
        </view>
      </template>

      <view v-else class="state">
        <text>{{ loadError || '暂无数据，请先登录并选择角色' }}</text>
        <text class="retry" @tap="loadMap">重试</text>
      </view>
    </view>
    <StudentNav active="vocab-map" />
  </view>
</template>

<script setup lang="ts">
import StudentNav from '@/components/StudentNav.vue'
import { ref, computed, onMounted, watch } from 'vue'
import { onLoad, onShow, onHide } from '@dcloudio/uni-app'
import { consumeMapTabBook } from '@/utils/navigation'
import { useVocabularyStore } from '@/stores/vocabulary'
import { useUserStore } from '@/stores/user'
import { chineseAPI, vocabularyAPI } from '@/utils/api'
import { applyAppShell, requireReadySession } from '@/utils/subject'
import type { MapWordEntry, MasteryStatus, VocabularyMapData } from '@/types/map'
import { STATUS_LABELS, TOPIC_LABELS } from '@/types/map'
import { SCORE_BAND_LABELS, scoreBandOf, type ScoreBand, type WordScoreSummary } from '@/types/score'
import BookSwitcher from '@/components/BookSwitcher.vue'
import WordMasteryList from '@/components/map/WordMasteryList.vue'

type StatusFilter = 'all' | 'new' | 'learning' | 'mastered'
type ScoreFilter = 'all' | ScoreBand

const PAGE_SIZE = 50

const vocabStore = useVocabularyStore()
const userStore = useUserStore()
const chineseCoverage = ref<any>({})
const scope = ref<'book' | 'global'>('book')
const selectedBook = ref(vocabStore.currentBookCode || 'mse-ket')
const loading = ref(false)
const loadError = ref('')
const query = ref('')
const topic = ref('')
const status = ref<StatusFilter>('all')
const scoreBand = ref<ScoreFilter>('all')
const studentScore = ref<WordScoreSummary | null>(null)
const page = ref(1)

const bandChips: Array<{ key: ScoreBand; label: string }> =
  (['mastered', 'proficient', 'familiar', 'understanding', 'weak'] as ScoreBand[])
    .map(key => ({ key, label: SCORE_BAND_LABELS[key] }))

const statusOptions: Array<{ key: StatusFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'new', label: '未学' },
  { key: 'learning', label: '学习中' },
  { key: 'mastered', label: '已掌握' }
]

const mapData = computed<VocabularyMapData | null>(() => {
  if (scope.value === 'global') return vocabStore.globalMapData
  return vocabStore.bookMapData
})

const wordCountLabel = computed(() => {
  const n = mapData.value?.words?.length || mapData.value?.book?.wordCount || 0
  return `${n.toLocaleString()} 词`
})

const topicOptions = computed(() => {
  const words = mapData.value?.words || []
  const keys = [...new Set(words.map(w => w.topic).filter(Boolean))] as string[]
  return keys.map(key => ({
    key,
    label: TOPIC_LABELS[key] || key
  }))
})

const scopeWords = computed(() => {
  const words = mapData.value?.words || []
  if (!topic.value) return words
  return words.filter((w) => w.topic === topic.value)
})

function rate(part: number, total: number) {
  if (!total) return 0
  return Math.round((part / total) * 100)
}

const scopeSummary = computed(() => {
  const words = scopeWords.value
  const total = words.length
  const recognize = words.filter((w) => (w.recognize ?? 0) >= 4).length
  const write = words.filter((w) => (w.write ?? 0) >= 4).length
  const both = words.filter((w) => w.status === 'mastered').length
  const learning = words.filter((w) => w.status === 'learning' || w.status === 'unfamiliar').length
  const fresh = words.filter((w) => w.status === 'unpracticed').length
  const topicLabel = topic.value ? (TOPIC_LABELS[topic.value] || topic.value) : ''
  const bookName = mapData.value?.book?.name
  const title = topicLabel || bookName || (scope.value === 'global' ? '全部词书' : '当前词书')
  return {
    title,
    total,
    recognize,
    write,
    both,
    learning,
    fresh,
    recognizeRate: rate(recognize, total),
    writeRate: rate(write, total),
    bothRate: rate(both, total),
    avgScore: mapData.value?.scoreSummary?.totalScore ?? 0,
    todayScore: mapData.value?.scoreSummary?.todayScore ?? 0
  }
})

const filteredWords = computed(() => {
  const words = mapData.value?.words || []
  const q = query.value.trim().toLowerCase()
  return words.filter((w) => {
    if (topic.value && w.topic !== topic.value) return false
    if (status.value === 'new' && w.status !== 'unpracticed') return false
    if (status.value === 'learning' && w.status !== 'learning' && w.status !== 'unfamiliar') return false
    if (status.value === 'mastered' && w.status !== 'mastered') return false
    if (scoreBand.value !== 'all') {
      if (!w.scorePracticed) return false
      if (scoreBandOf(w.score ?? 0) !== scoreBand.value) return false
    }
    if (q) {
      const hay = `${w.word} ${w.meaning}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
})

const pageCount = computed(() => Math.max(1, Math.ceil(filteredWords.value.length / PAGE_SIZE)))

const pagedWords = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE
  return filteredWords.value.slice(start, start + PAGE_SIZE)
})

const resultLabel = computed(() => {
  const total = filteredWords.value.length
  if (!total) return '0 个结果'
  const start = (page.value - 1) * PAGE_SIZE + 1
  const end = Math.min(page.value * PAGE_SIZE, total)
  return `${start.toLocaleString()}–${end.toLocaleString()} / 共 ${total.toLocaleString()} 词`
})

watch([query, topic, status, scoreBand, scope, selectedBook], () => {
  page.value = 1
})

watch(pageCount, (count) => {
  if (page.value > count) page.value = count
})

function goPage(next: number) {
  if (next < 1 || next > pageCount.value) return
  page.value = next
  // PC 壳层只滚动 uni-main，window.scrollTo 在那里不起作用
  const scroller = typeof document !== 'undefined' ? document.querySelector('uni-main') : null
  if (scroller) {
    scroller.scrollTo({ top: 0, behavior: 'smooth' })
  } else {
    uni.pageScrollTo({ scrollTop: 0, duration: 300 })
  }
}

const loadMap = async () => {
  loading.value = true
  loadError.value = ''
  page.value = 1
  try {
    if (scope.value === 'global') {
      await vocabStore.loadGlobalMap()
    } else {
      await vocabStore.loadBookMap(selectedBook.value)
    }
    const data = scope.value === 'global' ? vocabStore.globalMapData : vocabStore.bookMapData
    if (!data) loadError.value = '词汇数据加载失败，请确认已选择角色'
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : '词汇数据加载失败'
  } finally {
    loading.value = false
  }
}

const switchScope = async (next: 'book' | 'global') => {
  if (scope.value === next) return
  scope.value = next
  topic.value = ''
  page.value = 1
  await loadMap()
}

const onBookChange = async (code?: string) => {
  if (code) selectedBook.value = code
  topic.value = ''
  page.value = 1
  await loadMap()
}

const showWord = (word: MapWordEntry) => {
  const recognize = word.recognize == null ? '未练' : `${word.recognize}/5`
  const write = word.write == null ? '未练' : `${word.write}/5`
  const scoreLine = word.scorePracticed
    ? `综合 ${word.score ?? 0} 分（${word.scoreLabel || ''}）`
    : '综合分未建立'
  const todayLine = word.todayScore != null ? `今日 ${word.todayScore} 分` : '今天未练'
  const parts = `认读 ${word.recognizeScore ?? 0} · 拼写 ${word.writeScore ?? 0} · 拼读 ${word.typingScore ?? 0}`
  uni.showModal({
    title: word.word,
    content: `${word.meaning}\n\n${scoreLine}\n${todayLine}\n${parts}\n\n认识 ${recognize}\n会写 ${write}\n${word.skillLabel || STATUS_LABELS[word.status as MasteryStatus]}`,
    showCancel: false
  })
}

const loadStudentScore = async () => {
  try {
    const result = await vocabularyAPI.scores({ limit: 1 })
    const data = result.data as unknown as { summary: WordScoreSummary } | undefined
    studentScore.value = data?.summary ?? null
  } catch {
    studentScore.value = null
  }
}

function enterDesktopChrome() {
  if (typeof uni.hideTabBar === 'function') {
    uni.hideTabBar({ animation: false })
  }
  uni.setNavigationBarColor({
    frontColor: '#000000',
    backgroundColor: '#f6f1e7'
  })
}

function leaveDesktopChrome() {
  applyAppShell()
}

onLoad((queryParams) => {
  if (queryParams?.scope === 'global') scope.value = 'global'
  if (queryParams?.book) selectedBook.value = queryParams.book as string
})

onShow(async () => {
  if (!(await requireReadySession())) return
  enterDesktopChrome()
  uni.setNavigationBarTitle({ title: userStore.isChinese ? '覆盖' : '词汇' })
  if (userStore.isChinese) {
    try {
      chineseCoverage.value = await chineseAPI.coverage()
    } catch {
      chineseCoverage.value = {}
    }
    return
  }
  const bookFromTab = consumeMapTabBook()
  if (bookFromTab) {
    selectedBook.value = bookFromTab
    vocabStore.setCurrentBook(bookFromTab)
  }
  await loadMap()
  await loadStudentScore()
})

onHide(() => {
  leaveDesktopChrome()
})

onMounted(async () => {
  if (!(await requireReadySession())) return
  if (userStore.isChinese) return
  // onShow 已负责拉取词汇数据，这里只做一次性初始化，避免首屏重复请求
  await vocabStore.loadBooks()
  vocabStore.loadSettings()
})
</script>

<style lang="scss" scoped>
.atlas-page {
  --atlas-paper: var(--pc-main-bg, #f6f1e7);
  --atlas-card: #fffdf8;
  --atlas-ink: #1a2035;
  --atlas-ink-2: #434b65;
  --atlas-ink-3: #7a7d8a;
  --atlas-line: rgba(26, 32, 53, 0.1);
  --atlas-line-strong: rgba(26, 32, 53, 0.15);
  --atlas-serif: "Songti SC", "STSong", "Noto Serif SC", Georgia, serif;
  --atlas-sans: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif;
  --gutter: 28px;

  min-height: 100vh;
  background: var(--atlas-paper);
  color: var(--atlas-ink);
  font-family: var(--atlas-sans);
  padding-bottom: 80px;
}

.atlas-shell {
  width: min(1120px, 100%);
  margin: 0 auto;
  padding: 18px var(--gutter) 56px;
  box-sizing: border-box;
}

.atlas-head {
  display: grid;
  gap: 12px;
  align-items: end;
  margin-bottom: 12px;
}

@media (min-width: 900px) {
  .atlas-head {
    grid-template-columns: 1fr 380px;
  }
}

.eyebrow {
  display: block;
  font: 600 11.5px/1.2 var(--atlas-sans);
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--atlas-ink-3);
  margin-bottom: 8px;
}

.display {
  display: block;
  font-family: var(--atlas-serif);
  font-weight: 600;
  font-size: clamp(30px, 4.6vw, 52px);
  line-height: 1.12;
  letter-spacing: -0.02em;
  white-space: pre-line;
}

.lede {
  display: block;
  color: var(--atlas-ink-2);
  font-size: 16px;
  margin-top: 12px;
  max-width: 56ch;
  line-height: 1.55;
}

.lede-sm {
  display: block;
  margin-top: 8px;
  color: var(--atlas-ink-3);
  font-size: 14px;
}

.head-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.scope-seg,
.segmented {
  display: inline-flex;
  height: 36px;
  padding: 3px;
  gap: 2px;
  box-sizing: border-box;
  background: #eee7d9;
  border-radius: 999px;
  border: 1px solid var(--atlas-line);
}

.seg,
.seg-btn {
  height: 28px;
  padding: 0 12px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 500;
  color: var(--atlas-ink-3);
  line-height: 28px;
  white-space: nowrap;
  cursor: pointer;
}

.seg.is-on,
.seg-btn.is-on {
  background: var(--atlas-card);
  color: var(--atlas-ink);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(30, 38, 64, 0.06);
}

.book-slot {
  flex: 1;
  min-width: 200px;
  max-width: 380px;
}

.book-slot :deep(.book-switcher) {
  height: 36px;
  margin-bottom: 0;
  padding: 0 12px;
  box-sizing: border-box;
  border-radius: 999px;
  background: var(--atlas-card);
  border: 1px solid var(--atlas-line-strong);
  box-shadow: none;
}

.book-slot :deep(.book-icon) {
  display: none;
}

.book-slot :deep(.book-info) {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.book-slot :deep(.book-name) {
  display: inline-block;
  min-width: 0;
  font-size: 13px;
  color: var(--atlas-ink);
}

.book-slot :deep(.book-meta) {
  display: inline-block;
  flex: 0 0 auto;
  margin-top: 0;
  font-size: 11px;
  white-space: nowrap;
}

.book-slot :deep(.switch-hint) {
  margin-left: 10px;
  font-size: 11.5px;
  color: var(--atlas-ink-3);
}

.search {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 6px 0 12px;
  background: var(--atlas-card);
  border: 1px solid var(--atlas-line-strong);
  border-radius: 999px;
  color: var(--atlas-ink-3);
  box-shadow: 0 1px 2px rgba(30, 38, 64, 0.06);
  box-sizing: border-box;
}

.search-ico {
  font-size: 15px;
  opacity: 0.7;
}

.search-input {
  flex: 1;
  border: 0;
  outline: 0;
  background: transparent;
  font-size: 13.5px;
  color: var(--atlas-ink);
  min-width: 0;
  height: 32px;
}

.search-clear {
  width: 32px;
  height: 32px;
  line-height: 30px;
  text-align: center;
  border-radius: 50%;
  font-size: 20px;
  color: var(--atlas-ink-3);
}

.filters {
  display: grid;
  gap: 8px;
  margin-bottom: 10px;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 0;
}

.chip-btn {
  display: inline-block;
  height: 28px;
  line-height: 26px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid var(--atlas-line-strong);
  background: var(--atlas-card);
  color: var(--atlas-ink-2);
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
}

.chip-btn.is-on {
  background: var(--atlas-ink);
  border-color: var(--atlas-ink);
  color: var(--atlas-paper);
}

.coverage {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 14px;
  padding: 8px 12px;
  border-radius: 12px;
  background: var(--atlas-card, #fffdf8);
  border: 1px solid var(--atlas-line, rgba(31, 26, 20, 0.08));
  color: var(--atlas-ink-2, #3d4f4d);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.coverage-title {
  font-weight: 650;
  color: var(--atlas-ink, #1f1a14);
}

.filters-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.result-count {
  margin-left: auto;
  color: var(--atlas-ink-3);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

.desk-card {
  margin-top: 16px;
  padding: 18px 20px;
  border-radius: 16px;
  background: var(--atlas-card);
  border: 1px solid var(--atlas-line);
  box-shadow: 0 1px 2px rgba(30, 38, 64, 0.05);
}

.score-hero {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 18px;
  margin-bottom: 14px;
  padding: 18px 20px;
  border-radius: 16px;
  background: var(--atlas-card);
  border: 1px solid var(--atlas-line);
  box-shadow: 0 1px 2px rgba(30, 38, 64, 0.05);
}

.score-hero-main {
  display: flex;
  align-items: center;
  gap: 18px;
  flex-wrap: wrap;
}

.score-hero-figure {
  display: flex;
  align-items: baseline;
  gap: 3px;
}

.score-hero-num {
  font-family: var(--atlas-serif);
  font-size: 44px;
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.score-hero-unit {
  font-size: 14px;
  color: var(--atlas-ink-3);
}

.score-hero-copy {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.score-hero-title {
  font-weight: 650;
  font-size: 15px;
}

.score-hero-sub {
  font-size: 12.5px;
  color: var(--atlas-ink-3);
}

.score-bands {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
}

.band-chip {
  font-size: 11px;
  line-height: 1;
  padding: 4px 8px;
  border-radius: 999px;
  background: rgba(26, 32, 53, 0.06);
  color: var(--atlas-ink-2);
  font-variant-numeric: tabular-nums;
}

.band-chip.mastered {
  color: #4f7a4a;
  background: rgba(79, 122, 74, 0.13);
}

.band-chip.proficient {
  color: #0f6e6a;
  background: rgba(15, 110, 106, 0.12);
}

.band-chip.familiar {
  color: #8a6a1f;
  background: rgba(138, 106, 31, 0.12);
}

.band-chip.understanding {
  color: #8a5a3a;
  background: rgba(138, 90, 58, 0.12);
}

.band-chip.weak {
  color: #a34a3a;
  background: rgba(163, 74, 58, 0.12);
}

.score-hero-today {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  min-width: 96px;
}

.score-hero-today-label {
  font-size: 12px;
  color: var(--atlas-ink-3);
}

.score-hero-today-num {
  font-family: var(--atlas-serif);
  font-size: 32px;
  font-weight: 700;
  line-height: 1;
  color: #0f6e6a;
  font-variant-numeric: tabular-nums;
}

.score-hero-today-sub {
  font-size: 10.5px;
  color: var(--atlas-ink-3);
  text-align: right;
}

.score-chips {
  margin-top: 2px;
}

@media (max-width: 640px) {
  .score-hero {
    flex-direction: column;
    align-items: flex-start;
  }

  .score-hero-today {
    align-items: flex-start;
  }
}

.state {
  text-align: center;
  padding: 80px 24px;
  color: var(--atlas-ink-3);
  font-size: 15px;
}

.retry {
  display: inline-block;
  margin-top: 16px;
  color: #c4573a;
  font-weight: 600;
}

.pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  margin-top: 16px;
  padding: 8px 0 4px;
}

.pager-btn {
  min-width: 88px;
  height: 36px;
  line-height: 34px;
  text-align: center;
  padding: 0 16px;
  border-radius: 999px;
  border: 1px solid var(--atlas-line-strong);
  background: var(--atlas-card);
  color: var(--atlas-ink);
  font-size: 13.5px;
  font-weight: 600;
}

.pager-btn.is-disabled {
  opacity: 0.4;
  pointer-events: none;
}

.pager-info {
  color: var(--atlas-ink-3);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
</style>
