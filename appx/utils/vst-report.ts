import type {
  VstAnswerRecord,
  VstDeepReport,
  VstGroupStat,
  VstQuestionView,
  VstRadar
} from '@/services/vst'

/**
 * VST 报告页纯计算（方案 §五 step 4）：分带条形图、错题列表、选项判色、进度。
 * 页面只负责渲染；估分本身在服务端（vst-logic.assessVocabulary）。
 */

export interface VstBandRow {
  band: number
  /** 难度名次范围，如 1–500；旧版记录显示档号 */
  label: string
  asked: number
  correct: number
  /** 这一段掌握率百分比（acc × 100 取整） */
  accPct: number
  /** 条形图宽度 */
  pct: number
  /** 右侧说明；没出过题的段只给估计值 */
  meta: string
}

export interface VstWrongRow {
  index: number
  word: string
  meaning: string
  band: number
}

/** 难度段行：从易到难；条形宽度就是这一段的掌握率。 */
export function buildBandRows(radar: VstRadar | null): VstBandRow[] {
  return [...(radar?.bands ?? [])]
    .sort((a, b) => a.band - b.band)
    .map((item) => {
      const accPct = Math.round(item.acc * 100)
      const row: VstBandRow = {
        band: item.band,
        label: item.from != null && item.to != null ? `${item.from}–${item.to}` : `带 ${item.band}`,
        asked: item.asked,
        correct: item.correct,
        accPct,
        pct: accPct,
        meta: item.asked > 0 ? `${item.asked} 题对 ${item.correct} · ${accPct}%` : `未出题 · ${accPct}%`
      }
      return row
    })
}

/** 估分的九成区间；旧版记录没有区间时返回空串。 */
export function formatScoreRange(radar: VstRadar | null): string {
  if (radar?.low == null || radar.high == null || radar.high <= 0) return ''
  return `九成把握在 ${radar.low}～${radar.high} 词之间`
}
export interface VstGroupRow {
  id: string
  label: string
  pct: number
  text: string
  range: string
  /** 偏强 / 偏弱；持平为空串 */
  trend: string
}

export function buildGroupRows(groups: VstGroupStat[]): VstGroupRow[] {
  return groups.map((group) => {
    const row: VstGroupRow = {
      id: group.id,
      label: group.label,
      pct: group.size > 0 ? Math.round((group.known / group.size) * 100) : 0,
      text: `约 ${group.known} / ${group.size} 词`,
      range: `可能在 ${group.low}～${group.high} 之间`,
      trend: group.trend === 'strong' ? '偏强' : group.trend === 'weak' ? '偏弱' : ''
    }
    return row
  })
}

/** 短板和建议：偏弱、偏强的分类，以及下一步该学的考试词表。 */
export function buildAdvice(report: VstDeepReport): string[] {
  const all = [...report.stages, ...report.lists, ...report.themes]
  const names = (trend: string) => all.filter((group) => group.trend === trend).map((group) => group.label)
  const weak = names('weak')
  const strong = names('strong')
  const lines: string[] = []
  lines.push(weak.length > 0 ? `短板：${weak.join('、')}，明显低于你的整体水平。` : '没有发现明显的短板。')
  if (report.themes.length === 0) lines.push('词汇量还不到 1500 词，这次没有做主题加测。')
  if (strong.length > 0) lines.push(`长处：${strong.join('、')}，高于你的整体水平。`)
  lines.push(
    report.nextBook != null
      ? `${report.nextBook.label}词表还没掌握到九成，建议先补这一本。`
      : '各考试词表都已掌握九成以上。'
  )
  return lines
}

/** 测试类型名称；classic / cat 是旧版记录。 */
export function flowText(flow: string): string {
  if (flow === 'deep') return '深度'
  if (flow === 'normal') return '普通'
  return flow === 'cat' ? '自适应' : '经典'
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