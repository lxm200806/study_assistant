<template>
  <view v-if="visible">
    <view class="student-nav">
      <view
        v-for="item in primaryItems"
        :key="item.key"
        :class="['nav-item', active === item.key ? 'is-on' : '']"
        @tap="goPrimary(item)"
      >
        <text class="nav-glyph">{{ item.glyph }}</text>
        <text class="nav-label">{{ item.label }}</text>
      </view>
      <view :class="['nav-item', moreActive ? 'is-on' : '']" @tap="openMore">
        <text class="nav-glyph">⋯</text>
        <text class="nav-label">更多</text>
      </view>
    </view>
    <view class="student-nav-space" />
  </view>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useUserStore } from '@/stores/user'
import { openPage, reLaunchPage } from '@/utils/navigation'
import { lastPrimaryBookCode, lastPrimaryUnitId } from '@/utils/primary-session'

type NavItem = {
  key: string
  label: string
  glyph: string
  url: string
}

const props = defineProps<{ active?: string }>()
const userStore = useUserStore()
const windowWidth = ref(0)

const ENGLISH_PRIMARY: NavItem[] = [
  { key: 'vocab', label: '词汇练习', glyph: '练', url: '/pages/vocabulary-practice/index' },
  { key: 'article', label: '文章练习', glyph: '文', url: '/pages/primary/index' },
  { key: 'books', label: '词书', glyph: '书', url: '/pages/books/books' },
  { key: 'vocab-map', label: '词汇', glyph: '词', url: '/pages/vocabulary-map/vocabulary-map' }
]
const ENGLISH_MORE: NavItem[] = [
  { key: 'speaking', label: '口语', glyph: '说', url: '/pages/speaking/speaking' },
  { key: 'theme', label: '主题', glyph: '题', url: '/pages/theme/theme' }
]
const CHINESE_PRIMARY: NavItem[] = [
  { key: 'home', label: '今日', glyph: '日', url: '/pages/home/home' },
  { key: 'mastery', label: '掌握', glyph: '握', url: '/pages/vocabulary/vocabulary' },
  { key: 'vocab-map', label: '覆盖', glyph: '覆', url: '/pages/vocabulary-map/vocabulary-map' }
]
const CHINESE_MORE: NavItem[] = [
  { key: 'theme', label: '主题', glyph: '题', url: '/pages/theme/theme' }
]

const primaryItems = computed(() => (userStore.isChinese ? CHINESE_PRIMARY : ENGLISH_PRIMARY))
const moreItems = computed(() => (userStore.isChinese ? CHINESE_MORE : ENGLISH_MORE))
const moreActive = computed(() => moreItems.value.some(item => item.key === props.active))
const visible = computed(
  () => userStore.isStudentRole && windowWidth.value > 0 && windowWidth.value < 768
)

function readWindowWidth() {
  try {
    const uniAny = uni as unknown as { getWindowInfo?: () => { windowWidth?: number } }
    const width = uniAny.getWindowInfo?.().windowWidth ?? uni.getSystemInfoSync().windowWidth
    windowWidth.value = Number(width) || 0
  } catch {
    windowWidth.value = 0
  }
}

function hideNativeTabBar() {
  if (typeof uni.hideTabBar === 'function') {
    uni.hideTabBar({ animation: false, fail() {} })
  }
}

onMounted(() => {
  readWindowWidth()
  if (visible.value) hideNativeTabBar()
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('resize', readWindowWidth)
  }
})

onUnmounted(() => {
  if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
    window.removeEventListener('resize', readWindowWidth)
  }
})

function currentPath(): string {
  try {
    const pages = getCurrentPages()
    const page = pages[pages.length - 1] as { route?: string } | undefined
    return page?.route ? `/${page.route}` : ''
  } catch {
    return ''
  }
}

function openArticle() {
  if (currentPath().startsWith('/pages/primary/')) {
    reLaunchPage('/pages/primary/index')
    return
  }
  const code = lastPrimaryBookCode()
  if (!code) {
    reLaunchPage('/pages/primary/index')
    return
  }
  const unit = lastPrimaryUnitId(code)
  reLaunchPage(
    unit
      ? `/pages/primary/unit?code=${encodeURIComponent(code)}&id=${encodeURIComponent(unit)}`
      : `/pages/primary/book?code=${encodeURIComponent(code)}`
  )
}

function goPrimary(item: NavItem) {
  if (item.key === 'article') {
    openArticle()
    return
  }
  if (currentPath().split('?')[0] === item.url) return
  reLaunchPage(item.url)
}

function openMore() {
  const items = moreItems.value
  const labels = [...items.map(item => item.label), '切换角色']
  uni.showActionSheet({
    itemList: labels,
    success: res => {
      if (res.tapIndex === items.length) {
        uni.reLaunch({ url: '/pages/family/students' })
        return
      }
      const item = items[res.tapIndex]
      if (item) openPage(item.url)
    },
    fail: () => {}
  })
}
</script>

<style scoped lang="scss">
.student-nav {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 900;
  display: flex;
  align-items: stretch;
  height: 54px;
  box-sizing: content-box;
  padding-bottom: constant(safe-area-inset-bottom);
  padding-bottom: env(safe-area-inset-bottom);
  background: var(--pc-surface-2, #fffdf8);
  border-top: 1px solid var(--pc-border, rgba(31, 26, 20, 0.1));
  box-shadow: 0 -8px 24px rgba(26, 32, 53, 0.06);
}

.nav-item {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  color: var(--pc-text-3, #8a8175);
}

.nav-item.is-on {
  color: var(--pc-accent, #0f6e6a);
}

.nav-glyph {
  width: 22px;
  height: 22px;
  line-height: 22px;
  border-radius: 7px;
  text-align: center;
  font-size: 14px;
  font-weight: 600;
}

.nav-item.is-on .nav-glyph {
  background: var(--pc-accent-soft, #e7f3ef);
}

.nav-label {
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
}

.student-nav-space {
  height: 54px;
  height: calc(54px + env(safe-area-inset-bottom));
}
</style>
