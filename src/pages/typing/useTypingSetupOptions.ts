import { ref } from 'vue'
import { loadTypingSource, saveTypingSource } from '@/utils/typing'
import type { Source } from './typing.types'

const SOURCES: Source[] = ['smart', 'recheck']
const COUNTS = [5, 10, 15, 20, 30, 40, 50]

/** 拼读设置页的词源和组大小；词汇练习只保留智能推荐 / 跨书核对。 */
export function useTypingSetupOptions() {
  const savedSource = loadTypingSource()
  const source = ref<Source>(
    SOURCES.includes(savedSource as Source) ? (savedSource as Source) : 'smart'
  )
  const groupSize = ref(20)

  function pickSource(key: Source) {
    source.value = key
    saveTypingSource(key)
  }

  return {
    source,
    groupSize,
    counts: COUNTS,
    pickSource
  }
}
