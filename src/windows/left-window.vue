<template>
  <view :class="['rail', expanded ? '' : 'is-narrow']" @mouseenter="hovering = true" @mouseleave="hovering = false" @focusin="focusWithin = true" @focusout="onRailFocusOut">
    <view class="rail-top">
      <view v-if="expanded" class="brand">
        <text class="brand-name" role="button" tabindex="0" @tap="userStore.goHome()" @keydown.enter.prevent="userStore.goHome()" @keydown.space.prevent="userStore.goHome()">知语</text>
        <view class="pin" role="button" tabindex="0" @keydown.enter.prevent="togglePin" @keydown.space.prevent="togglePin" :title="pinned ? '取消固定' : '固定侧栏'" @tap="togglePin">
          <PcRailIcon name="pin" />
        </view>
      </view>

      <view
        v-for="item in mainItems"
        :key="item.key"
        :class="['row', isCurrent(item) ? 'is-on' : '']"
        :title="item.label"
        role="button"
        tabindex="0"
        :aria-current="isCurrent(item) ? 'page' : undefined"
        @tap="openMain(item)"
        @keydown.enter.prevent="openMain(item)"
        @keydown.space.prevent="openMain(item)"
      >
        <PcRailIcon :name="item.icon" />
        <text class="label">{{ item.label }}</text>
      </view>

      <template v-if="moreItems.length">
        <view
          :class="['row', 'more-toggle', !moreOpen && moreCurrent ? 'is-on' : '']"
          title="发展"
          role="button"
          tabindex="0"
          :aria-expanded="moreOpen"
          @tap="moreOpen = !moreOpen"
          @keydown.enter.prevent="moreOpen = !moreOpen"
          @keydown.space.prevent="moreOpen = !moreOpen"
        >
          <PcRailIcon name="layers" />
          <text class="label">发展</text>
          <text class="chev">{{ moreOpen ? '▴' : '▾' }}</text>
        </view>
        <view v-show="expanded && moreOpen" class="more">
          <view
            v-for="item in moreItems"
            :key="item.key"
            :class="['row', 'sub', isCurrent(item) ? 'is-on' : '']"
            :title="item.label"
            role="button"
            tabindex="0"
            :aria-current="isCurrent(item) ? 'page' : undefined"
            @tap="open(item.url)"
            @keydown.enter.prevent="open(item.url)"
            @keydown.space.prevent="open(item.url)"
          >
            <PcRailIcon :name="item.icon" />
            <text class="label">{{ item.label }}</text>
          </view>
        </view>
      </template>
    </view>

    <view class="rail-foot">
      <view v-if="expanded && userStore.isParent" class="subject">
        <text role="button" tabindex="0" :class="['subject-btn', !userStore.isChinese ? 'is-on' : '']" @tap="switchSubject('english')" @keydown.enter.prevent="switchSubject('english')" @keydown.space.prevent="switchSubject('english')">英语</text>
        <text role="button" tabindex="0" :class="['subject-btn', userStore.isChinese ? 'is-on' : '']" @tap="switchSubject('chinese')" @keydown.enter.prevent="switchSubject('chinese')" @keydown.space.prevent="switchSubject('chinese')">语文</text>
      </view>
      <view v-if="switchOpen" class="switch-pop" @tap.stop>
        <view class="switch-item" role="button" tabindex="0" @tap="enterAccount" @keydown.enter.prevent="enterAccount" @keydown.space.prevent="enterAccount">
          <text class="switch-name">{{ accountName }}</text>
          <text class="switch-note">账号</text>
        </view>
        <view
          v-for="item in userStore.children"
          :key="item.id"
          class="switch-item"
          role="button"
          tabindex="0"
          @tap="enterRole(item.id)"
          @keydown.enter.prevent="enterRole(item.id)"
          @keydown.space.prevent="enterRole(item.id)"
        >
          <text class="switch-name">{{ item.name }}</text>
        </view>
        <text v-if="!userStore.children.length" class="switch-empty">还没有角色</text>
      </view>
      <view role="button" tabindex="0" :aria-expanded="switchOpen" :class="['row', switchOpen ? 'is-on' : '']" title="切换" @tap.stop="switchOpen = !switchOpen" @keydown.enter.prevent="switchOpen = !switchOpen" @keydown.space.prevent="switchOpen = !switchOpen">
        <PcRailIcon name="mine" />
        <text class="label">{{ footLabel }}</text>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { onMounted } from 'vue'
import PcRailIcon from '@/components/PcRailIcon.vue'
import { useUserStore } from '@/stores/user'
import { isTabPage } from '@/utils/navigation'
import { applyRailWidth, installPcRouteSync, pcPath, pcQuery } from '@/utils/pc-route'
import { applyPcTheme } from '@/utils/pc-theme'
import { lastPrimaryBookCode, lastPrimaryUnitId } from '@/utils/primary-session'
import type { Subject } from '@/utils/subject'

type RailItem = {
  key: string
  label: string
  url: string
  icon: string
  show: () => boolean
  match: (path: string) => boolean
}

const userStore = useUserStore()
const pinned = ref(readPinned())
const hovering = ref(false)
const focusWithin = ref(false)
const moreOpen = ref(false)
const switchOpen = ref(false)
const accountName = computed(() => userStore.displayName || userStore.username || '账号')
const expanded = computed(() => pinned.value || hovering.value || focusWithin.value)

const themeItem = (): RailItem =>
  item('theme', '主题', '/pages/theme/theme', 'theme')

const mainItems = computed<RailItem[]>(() => {
  const chinese = userStore.isChinese
  const student = userStore.isStudentRole
  const parent = userStore.isParent
  const items: RailItem[] = []
  if (parent) {
    items.push(
      item('students', '角色', '/pages/family/students', 'users'),
      item('member', '会员', '/pages/membership/membership', 'crown')
    )
    if (!chinese) {
      items.push(item('books', '词书', '/pages/books/books', 'library'))
    }
    items.push(themeItem())
    if (userStore.isAdmin) items.push(item('admin', '词库', '/pages/admin/admin', 'gear'))
    return items
  }
  // 语文仍用今日看课程；英语只留「词汇练习」和「文章练习」两个主入口。
  if (chinese && student) {
    items.push(
      {
        key: 'home',
        label: '今日',
        url: '/pages/home/home',
        icon: 'home',
        show: () => true,
        match: (path) => path === '/pages/home/home'
      },
      themeItem()
    )
  }
  if (!chinese && student) {
    items.push(
      {
        key: 'vocab',
        label: '词汇练习',
        url: '/pages/vocabulary-practice/index',
        icon: 'book',
        show: () => true,
        match: (path) =>
          path === '/pages/vocabulary-practice/index' ||
          path.startsWith('/pages/recognition/') ||
          (path.startsWith('/pages/typing/') && !pcQuery.value.includes('lane=article'))
      },
      {
        key: 'article',
        label: '文章练习',
        url: '/pages/primary/index',
        icon: 'materials',
        show: () => true,
        match: (path) =>
          path.startsWith('/pages/primary/') ||
          (path.startsWith('/pages/typing/') && pcQuery.value.includes('lane=article'))
      }
    )
  }
  return items.filter((item) => item.show())
})

const moreItems = computed<RailItem[]>(() => {
  const chinese = userStore.isChinese
  const student = userStore.isStudentRole
  const items: RailItem[] = []

  if (!chinese && student) {
    items.push(
      item('books', '词书', '/pages/books/books', 'library'),
      {
        key: 'atlas',
        label: '词汇',
        url: '/pages/vocabulary-map/vocabulary-map',
        icon: 'atlas',
        show: () => true,
        match: (path) =>
          path === '/pages/vocabulary-map/vocabulary-map' ||
          path === '/pages/vocabulary/vocabulary'
      },
      item('speak', '口语', '/pages/speaking/speaking', 'speak'),
      themeItem()
    )
  }
  return items
})

const moreCurrent = computed(() => moreItems.value.some((item) => item.match(pcPath.value)))
const footLabel = computed(() => {
  if (userStore.isStudentRole) return userStore.learnerName || '角色'
  return '账号'
})

watch(expanded, (open) => applyRailWidth(open))
watch(pcPath, (path) => {
  if (moreItems.value.some((item) => item.match(path))) moreOpen.value = true
  applyRailWidth(expanded.value)
})

onMounted(() => {
  installPcRouteSync()
  applyRailWidth(expanded.value)
  applyPcTheme()
})

function item(key: string, label: string, url: string, icon: string): RailItem {
  return {
    key,
    label,
    url,
    icon,
    show: () => true,
    match: (path) => path === url || path.startsWith(`${url}?`)
  }
}

function isCurrent(entry: RailItem) {
  return entry.match(pcPath.value)
}

function open(url: string) {
  const path = url.split('?')[0]
  if (path === pcPath.value) return
  if (isTabPage(path)) {
    uni.switchTab({ url: path })
    return
  }
  uni.navigateTo({ url })
}

function openMain(entry: RailItem) {
  if (entry.key === 'article') {
    openArticlePractice()
    return
  }
  open(entry.url)
}

function openArticlePractice() {
  // 已经在文章练习里时，再点一次侧栏入口回到课本目录，方便换书。
  if (pcPath.value.startsWith('/pages/primary/')) {
    open('/pages/primary/index')
    return
  }
  const code = lastPrimaryBookCode()
  if (!code) {
    open('/pages/primary/index')
    return
  }
  const unit = lastPrimaryUnitId(code)
  if (unit) {
    open(`/pages/primary/unit?code=${encodeURIComponent(code)}&id=${encodeURIComponent(unit)}`)
    return
  }
  open(`/pages/primary/book?code=${encodeURIComponent(code)}`)
}

function togglePin() {
  pinned.value = !pinned.value
  try {
    localStorage.setItem('pc-rail-pinned', pinned.value ? '1' : '0')
  } catch {
    /* storage can be unavailable in private mode */
  }
  if (!pinned.value) hovering.value = true
}

async function enterAccount() {
  switchOpen.value = false
  try {
    if (!userStore.isParent) await userStore.chooseParentRole()
    userStore.goHome()
  } catch (error: any) {
    uni.showToast({ title: error.message || '进入失败', icon: 'none' })
  }
}

async function enterRole(id: string) {
  switchOpen.value = false
  try {
    if (!(userStore.isStudentRole && userStore.activeLearnerId === id)) {
      await userStore.chooseStudentRole(id)
    }
    userStore.goHome()
  } catch (error: any) {
    uni.showToast({ title: error.message || '进入失败', icon: 'none' })
  }
}

async function switchSubject(subject: Subject) {
  if (userStore.activeSubject === subject) return
  await userStore.setSubject(subject)
}

function onRailFocusOut(event: FocusEvent) {
  const rail = event.currentTarget as HTMLElement | null
  const next = event.relatedTarget as Node | null
  if (next && rail && rail.contains(next)) return
  focusWithin.value = false
}

function readPinned() {
  try {
    return localStorage.getItem('pc-rail-pinned') !== '0'
  } catch {
    return true
  }
}
</script>

<style scoped lang="scss">
.rail {
  height: 100vh;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  background: var(--pc-rail-bg, #e8eaed);
  color: var(--pc-rail-text, #2c3338);
  box-sizing: border-box;
  user-select: none;
  overflow: hidden;
}

.rail-top {
  flex: 1;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  padding: 16px 12px 8px;
}

.rail-foot {
  position: relative;
  padding: 8px 12px 14px;
  border-top: 1px solid var(--pc-rail-border, rgba(44, 51, 56, 0.08));
}

.switch-pop {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: calc(100% - 4px);
  max-height: 280px;
  overflow: auto;
  background: var(--pc-surface-2);
  border: 1px solid var(--pc-rail-border, rgba(44, 51, 56, 0.08));
  border-radius: 12px;
  padding: 6px;
  box-shadow: 0 8px 24px rgba(31, 26, 20, 0.08);
  z-index: 4;
}

.switch-item {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  cursor: pointer;
}

.switch-item:hover {
  background: var(--pc-rail-hover, #dfe2e6);
}

.switch-name {
  font-size: 14px;
  color: var(--pc-rail-text, #2c3338);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.switch-note, .switch-empty {
  font-size: 12px;
  color: var(--pc-rail-muted, #6b7280);
}

.switch-empty {
  display: block;
  padding: 8px 10px;
}

.brand {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 8px 12px;
}

.brand-name {
  font-size: 16px;
  font-weight: 650;
  letter-spacing: 0.01em;
  white-space: nowrap;
}

.pin {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--pc-rail-border, rgba(44, 51, 56, 0.12));
  border-radius: 8px;
  color: var(--pc-rail-muted, #6b7280);
  cursor: pointer;
  flex: 0 0 auto;
}

.pin :deep(.rail-ico) {
  width: 16px;
  height: 16px;
  transform: rotate(-45deg);
}

.row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 40px;
  margin: 4px 0;
  padding: 8px 10px;
  border-radius: 8px;
  color: var(--pc-rail-text, #2c3338);
  cursor: pointer;
  box-sizing: border-box;
}

.row:hover {
  background: var(--pc-rail-hover, #dfe2e6);
}

.row:focus-visible,
.brand-name:focus-visible,
.pin:focus-visible,
.subject-btn:focus-visible,
.switch-item:focus-visible {
  outline: 2px solid var(--pc-accent, #0f6e6a);
  outline-offset: 2px;
}

.row.is-on {
  background: var(--pc-rail-on, #d4d8dd);
  font-weight: 600;
}

.label {
  font-size: 14px;
  line-height: 1.2;
  white-space: nowrap;
}

.chev {
  margin-left: auto;
  color: var(--pc-rail-muted, #6b7280);
  font-size: 11px;
}

.more .sub {
  padding-left: 16px;
}

.subject {
  display: flex;
  gap: 4px;
  padding: 4px;
  margin-bottom: 6px;
  background: var(--pc-rail-hover, #dfe2e6);
  border-radius: 999px;
}

.subject-btn {
  flex: 1;
  text-align: center;
  height: 28px;
  line-height: 28px;
  border-radius: 999px;
  font-size: 13px;
  color: var(--pc-rail-muted, #5c6570);
  cursor: pointer;
}

.subject-btn.is-on {
  background: var(--pc-surface-2);
  color: var(--pc-rail-text, #1f1a14);
  font-weight: 650;
}

.is-narrow .label,
.is-narrow .chev {
  opacity: 0;
  width: 0;
  overflow: hidden;
  pointer-events: none;
}

.is-narrow .rail-top,
.is-narrow .rail-foot {
  padding-left: 10px;
  padding-right: 10px;
}
</style>
