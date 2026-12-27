import type { VstAnswerRecord, VstQuestionView, VstRadar } from '@/services/vst'

/**
 * VST 报告页纯计算（方案 §五 step 4）：分带条形图、错题列表、选项判色、进度。
 * 页面只负责渲染；估分本身在服务端（vst-logic.estimateRadar）。
 */

export interface VstBandRow {
  band: number
  asked: number
  correct: number
  /** 答对率百分比（acc × 100 取整） */
  accPct: number
  /** 贡献占比（contribution / 最大 contribution × 100，条形图宽度） */
  pct: number
}

export interface VstWrongRow {
  index: number
  word: string
  meaning: string
  band: number
}

/** 分带行：按 band 升序；条形宽度以最大贡献为 100%。 */
export function buildBandRows(radar: VstRadar | null): VstBandRow[] {
  const bands = radar?.bands ?? []
  let max = 1
  for (const item of bands) {
    if (item.contribution > max) max = item.contribution
  }
  return [...bands]
    .sort((a, b) => a.band - b.band)
    .map((item) => {
      const row: VstBandRow = {
        band: item.band,
        asked: item.asked,
        correct: item.correct,
        accPct: Math.round(item.acc * 100),
        pct: Math.round((item.contribution / max) * 100)
      }
      return row
    })
}

/** 错题行：answers 里 isCorrect=false 的，按 index 回查题目视图拿中文义。 */
export function buildWrongRows(
  answers: VstAnswerRecord[],
  questions: VstQuestionView[]
): VstWrongRow[] {
  return answers
    .filter((item) => !item.isCorrect)
    .map((item) => {
      const q = questions.find((question) => question.index === item.index)
      const row: VstWrongRow = {
        index: item.index,
        word: item.word,
        meaning: q != null ? q.meaningZh : '',
        band: item.band
      }
      return row
    })
}

/** 选项判色：答题后 correctOption → 'correct'，选错的选项 → 'wrong'。 */
export function optionClassFor(
  answered: boolean,
  index: number,
  correctOption: number,
  optionIndex: number,
  isCorrect: boolean
): string {
  if (!answered) return ''
  if (index === correctOption) return 'correct'
  if (index === optionIndex && !isCorrect) return 'wrong'
  return ''
}

/** 进度百分比（clamp 0–100）。 */
export function progressPct(answeredCount: number, total: number): number {
  if (total <= 0) return 0
  return Math.min(100, Math.round((answeredCount / total) * 100))
}

/** 历史记录时间：MM-DD HH:mm（本地时区）；解析失败返回空串。 */
export function formatVstTime(iso: string | null): string {
  if (iso == null || iso.length === 0) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`)
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}