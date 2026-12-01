<template>
  <view class="desk">
    <view v-if="loading" class="state">加载单元…</view>
    <view v-else-if="error" class="state">
      <text class="state-text">{{ error }}</text>
      <button class="btn ghost" @tap="loadBook">重试</button>
    </view>

    <template v-else-if="data">
      <view class="hero">
        <view class="hero-top">
          <text class="eyebrow">{{ data.book.level }}</text>
          <text v-if="current" class="current-tag">当前词书</text>
        </view>
        <text class="title">{{ data.book.name }}</text>
        <text v-if="data.book.description" class="lede">{{ data.book.description }}</text>
        <view class="stats">
          <text class="stat">{{ data.book.wordCount }} 词</text>
          <text class="stat">{{ data.unitCount }} 个单元</text>
          <text class="stat">{{ data.book.isFree ? '免费' : '会员' }}</text>
        </view>
        <button v-if="!current" class="btn primary choose" @tap="chooseBook">使用这本词书</button>
      </view>

      <view v-if="!data.units.length" class="empty">这本词书暂无单元数据</view>

      <view v-for="(unit, index) in data.units" :key="unit.id" class="unit">
        <view class="unit-head" @tap="toggleUnit(unit.id)">
          <text class="unit-no">{{ index + 1 }}</text>
          <view class="unit-copy">
            <text class="unit-title">{{ unit.title }}</text>
            <text class="unit-meta">{{ unit.wordCount }} 词</text>
          </view>
          <text class="chevron">{{ isOpen(unit.id) ? '⌄' : '›' }}</text>
        </view>

        <view v-if="isOpen(unit.id)" class="unit-body">
          <text v-if="isUnitLoading(unit.id)" class="hint">加载单词…</text>
          <view v-else-if="wordsOf(unit.id).length" class="words">
            <view v-for="word in wordsOf(unit.id)" :key="word.id" class="word-row">
              <view class="word-main">
                <text class="word">{{ word.word }}</text>
                <text v-if="word.phonetic" class="phonetic">{{ word.phonetic }}</text>
              </view>
              <text class="meaning">{{ word.meaning }}</text>
            </view>
          </view>
          <text v-else class="hint">暂无单词</text>
        </view>
      </view>
    </template>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { bookAPI } from '@/api/learning'
import type { BookUnitData, BookUnitsData } from '@/types/api-contract'
import { useVocabularyStore } from '@/stores/vocabulary'
import { requireSubject } from '@/utils/subject'

type UnitWords = BookUnitData['words']

const vocabStore = useVocabularyStore()
const code = ref('')
const loading = ref(true)
const error = ref('')
const data = ref<BookUnitsData | null>(null)
const openUnits = ref<Set<string>>(new Set())
const loadingUnits = ref<Set<string>>(new Set())
const unitWords = ref<Record<string, UnitWords>>({})

const current = computed(() => data.value?.book.code === vocabStore.currentBookCode)

onLoad((query) => {
  code.value = String(query?.code || '').trim()
  if (!code.value) {
    loading.value = false
    error.value = '缺少词书编码'
    return
  }
  void loadBook()
})

onShow(async () => {
  await requireSubject('english', 'any')
})

async function loadBook() {
  if (!code.value) return
  loading.value = true
  error.value = ''
  try {
    const result = await bookAPI.units(code.value)
    data.value = result.data || null
    if (!data.value) {
      error.value = '没有找到这本词书'
    } else if (data.value.units.length) {
      const first = data.value.units[0].id
      openUnits.value = new Set([first])
      void loadUnitWords(first)
    }
  } catch (err) {
    console.error(err)
    error.value = '词书加载失败，请稍后重试'
  } finally {
    loading.value = false
  }
}

const isOpen = (unitId: string) => openUnits.value.has(unitId)
const isUnitLoading = (unitId: string) => loadingUnits.value.has(unitId)
const wordsOf = (unitId: string) => unitWords.value[unitId] || []

function toggleUnit(unitId: string) {
  const next = new Set(openUnits.value)
  if (next.has(unitId)) {
    next.delete(unitId)
  } else {
    next.add(unitId)
    void loadUnitWords(unitId)
  }
  openUnits.value = next
}

async function loadUnitWords(unitId: string) {
  if (unitWords.value[unitId] || loadingUnits.value.has(unitId)) return
  loadingUnits.value = new Set(loadingUnits.value).add(unitId)
  try {
    const result = await bookAPI.unit(code.value, unitId)
    unitWords.value = { ...unitWords.value, [unitId]: result.data?.words || [] }
  } catch (err) {
    console.error(err)
    uni.showToast({ title: '单元加载失败', icon: 'none' })
  } finally {
    const next = new Set(loadingUnits.value)
    next.delete(unitId)
    loadingUnits.value = next
  }
}

function chooseBook() {
  if (!data.value) return
  vocabStore.setCurrentBook(data.value.book.code)
  uni.showToast({ title: '已选择该词书', icon: 'success' })
}
</script>

<style lang="scss" scoped>
.desk {
  min-height: 100vh;
  background: var(--pc-main-bg, #f4f1ea);
  color: var(--pc-text, #1f1a14);
  padding: 28px 22px 80px;
  max-width: 760px;
  margin: 0 auto;
  font-family: 'Avenir Next', 'Segoe UI', 'PingFang SC', 'Noto Sans SC', sans-serif;
  box-sizing: border-box;
}

.state {
  padding: 48px 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  color: var(--pc-text-2, #6d645b);
  font-size: 14px;
}

.state-text {
  display: block;
  line-height: 1.5;
}

.hero {
  padding: 22px;
  margin-bottom: 24px;
  border-radius: 16px;
  background: var(--pc-surface-2, #fffdf8);
  border: 1px solid var(--pc-border, rgba(31, 26, 20, 0.1));
  box-shadow: var(--pc-shadow, 0 18px 40px -18px rgba(26, 32, 53, 0.35));
}

.hero-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}

.eyebrow {
  font-size: 12px;
  letter-spacing: 0.16em;
  color: var(--pc-text-3, #8a8175);
}

.current-tag {
  font-size: 12px;
  color: var(--pc-accent, #0f6e6a);
  background: var(--pc-accent-soft, #e7f3ef);
  border-radius: 999px;
  padding: 3px 10px;
}

.title {
  display: block;
  font-size: 28px;
  font-weight: 700;
  line-height: 1.25;
  margin-bottom: 8px;
}

.lede {
  display: block;
  font-size: 13px;
  line-height: 1.6;
  color: var(--pc-text-2, #6d645b);
}

.stats {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  margin-top: 14px;
}

.stat {
  font-size: 13px;
  color: var(--pc-text-2, #6d645b);
}

.choose {
  margin-top: 18px;
}

.empty {
  padding: 32px 0;
  text-align: center;
  color: var(--pc-text-2, #6d645b);
  font-size: 14px;
}

.unit {
  border-top: 1px solid var(--pc-border, rgba(31, 26, 20, 0.1));
}

.unit-head {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  padding: 16px 4px;
  cursor: pointer;
}

.unit-no {
  min-width: 30px;
  padding-top: 3px;
  font-size: 12px;
  letter-spacing: 0.08em;
  color: var(--pc-text-3, #8a8175);
}

.unit-copy {
  flex: 1;
  min-width: 0;
}

.unit-title {
  display: block;
  font-size: 17px;
  font-weight: 600;
  line-height: 1.35;
}

.unit-meta {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  color: var(--pc-text-2, #6d645b);
}

.chevron {
  padding-top: 1px;
  font-size: 20px;
  line-height: 1.2;
  color: var(--pc-text-3, #8a8175);
}

.unit-body {
  padding: 0 4px 18px 44px;
}

.hint {
  display: block;
  padding: 8px 0;
  font-size: 13px;
  color: var(--pc-text-3, #8a8175);
}

.words {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.word-row {
  display: flex;
  align-items: baseline;
  gap: 14px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--pc-surface-2, #fffdf8);
  border: 1px solid var(--pc-border, rgba(31, 26, 20, 0.1));
}

.word-main {
  flex: 0 0 auto;
  min-width: 120px;
}

.word {
  font-size: 16px;
  font-weight: 600;
}

.phonetic {
  margin-left: 8px;
  font-size: 12px;
  color: var(--pc-text-3, #8a8175);
}

.meaning {
  flex: 1;
  font-size: 13px;
  line-height: 1.5;
  color: var(--pc-text-2, #6d645b);
}

.btn {
  margin: 0;
  padding: 0 18px;
  height: 38px;
  line-height: 38px;
  font-size: 14px;
  border-radius: 9px;
  border: none;

  &::after {
    border: none;
  }

  &.primary {
    background: var(--pc-solid, #1f1a14);
    color: var(--pc-on-solid, #f4f1ea);
  }

  &.ghost {
    background: var(--pc-surface-1, #efe6d6);
    color: var(--pc-text, #1f1a14);
  }
}

@media (max-width: 560px) {
  .desk {
    padding: 20px 16px 64px;
  }

  .hero {
    padding: 18px;
  }

  .title {
    font-size: 24px;
  }

  .unit-body {
    padding-left: 4px;
  }

  .word-row {
    flex-direction: column;
    gap: 6px;
  }

  .word-main {
    min-width: 0;
  }
}
</style>
