<template>
  <view>
    <view class="vlist">
      <view
        v-for="word in words"
        :key="word.wordId"
        class="row"
        @tap="emit('select', word)"
      >
        <view class="row-art">
          <view class="row-plate" :style="{ background: plateColor(word) }">
            <text>{{ (word.word || '?').charAt(0).toUpperCase() }}</text>
          </view>
        </view>
        <text class="row-word">{{ word.word }}</text>
        <text class="row-ipa">{{ phoneticOf(word) }}</text>
        <text class="row-zh">{{ word.meaning || '—' }}</text>
        <text class="row-skill">{{ word.skillLabel || '' }}</text>
        <view :class="['row-dot', statusClass(word.status)]" />
        <view
          class="speak"
          :class="speakingId === word.wordId ? 'is-on' : ''"
          @tap.stop="playWord(word)"
        >
          <text class="speak-icon">♪</text>
        </view>
      </view>
    </view>

    <view v-if="!words.length" class="empty-atlas">
      <text>没有匹配的词，换个筛选条件试试。</text>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import type { MapWordEntry, MasteryStatus } from '@/types/map'
import { speakWord, unlockTtsPlayback } from '@/utils/tts'

defineProps<{
  words: MapWordEntry[]
}>()

const emit = defineEmits<{
  select: [word: MapWordEntry]
}>()

const speakingId = ref('')
const PLATE_HUES = ['#C4573A', '#7F9B77', '#D9A03A', '#5F7FA3', '#A86B8C', '#4E7C76']

function phoneticOf(word: MapWordEntry) {
  return word.phoneticUs || word.phonetic || word.phoneticUk || ''
}

function statusClass(status: MasteryStatus) {
  if (status === 'mastered') return 'is-mastered'
  if (status === 'learning' || status === 'unfamiliar') return 'is-learning'
  return ''
}

function plateColor(word: MapWordEntry) {
  const seed = (word.word || word.wordId || '').length + (word.topic || '').length
  return PLATE_HUES[seed % PLATE_HUES.length]
}

async function playWord(word: MapWordEntry) {
  if (!word.word) return
  speakingId.value = word.wordId
  try {
    await unlockTtsPlayback()
    await speakWord(word.word)
  } catch {
    // ignore playback errors in the mastery list
  } finally {
    if (speakingId.value === word.wordId) speakingId.value = ''
  }
}
</script>

<style lang="scss" scoped>
.vlist {
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}

.row {
  display: grid;
  grid-template-columns: 48px minmax(90px, 180px) minmax(0, 140px) 1fr auto 12px 36px;
  align-items: center;
  gap: 14px;
  padding: 6px 10px;
  border-radius: 14px;
  background: transparent;
  min-height: 60px;
  box-sizing: border-box;
  cursor: pointer;
}

.row:active {
  background: rgba(26, 32, 53, 0.04);
}

.row-art {
  width: 48px;
  height: 48px;
  border-radius: 12px;
  overflow: hidden;
  background: #ece3d2;
}

.row-plate {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-weight: 700;
  font-size: 16px;
}

.row-word {
  font-family: var(--atlas-serif);
  font-weight: 600;
  font-size: 17px;
  color: var(--atlas-ink, #1a2035);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-ipa {
  font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
  font-size: 13px;
  color: var(--atlas-ink-3, #7a7d8a);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-zh {
  font-size: 13.5px;
  color: var(--atlas-ink-3, #7a7d8a);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-skill {
  font-size: 12px;
  color: #0f6e6a;
  white-space: nowrap;
}

.row-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: transparent;
  justify-self: center;
}

.row-dot.is-learning {
  background: #cb922c;
}

.row-dot.is-mastered {
  background: #6a8c63;
}

.speak {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  color: var(--atlas-ink-2, #434b65);
  background: transparent;
  transition: background 0.15s, color 0.15s;
}

.speak:hover,
.speak.is-on {
  background: #f5ddd1;
  color: #c4573a;
}

.speak-icon {
  font-size: 15px;
  line-height: 1;
}

.empty-atlas {
  text-align: center;
  padding: 120rpx 40rpx;
  color: var(--atlas-ink-3, #7a7d8a);
  font-size: 28rpx;
}

@media (max-width: 720px) {
  .row {
    grid-template-columns: 44px minmax(70px, 1fr) minmax(0, 1.2fr) auto 10px 34px;
  }

  .row-ipa {
    display: none;
  }
}
</style>
