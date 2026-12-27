import type { Vocabulary, WordExampleItem } from '@/types/learning'
import type { QuizOption } from '@/utils/quiz-options'
import {
  averageScore,
  buildRoundReportRow,
  type RoundReportRow,
  type WordScoreSnapshot
} from '@/utils/round-report'

export type RecognitionPhase = 'setup' | 'study' | 'quiz' | 'review' | 'done'

export type RecognitionRoundRow = RoundReportRow
export type { WordScoreSnapshot }
export { averageScore }

/** 生成 0..length-1 的随机顺序（Fisher-Yates）；random 可注入便于测试。 */
export function shuffleIndexOrder(length: number, random: () => number = Math.random): number[] {
  const order: number[] = []
  for (let i = 0; i < length; i++) order.push(i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const temp = order[i]
    order[i] = order[j]
    order[j] = temp
  }
  return order
}

/** 认读练习进度百分比：按实际要学的词数加要考的词数计算。 */
export function recognitionProgressPct(
  phase: RecognitionPhase,
  wordCount: number,
  studyCount: number,
  studyIndex: number,
  quizIndex: number,
  answered: boolean
): number {
  const total = Math.max(1, studyCount + wordCount)
  if (phase === 'study') return Math.min(100, Math.round((studyIndex / total) * 100))
  if (phase === 'quiz' || phase === 'review') {
    return Math.min(100, Math.round(((studyCount + quizIndex + (answered ? 1 : 0)) / total) * 100))
  }
  return 100
}

/** 一次点选的结果；null 表示可以重选。筛选只认第一次选择。 */
export function recognitionChoiceResult(
  screenMode: boolean,
  isRight: boolean,
  missedBefore: boolean
): { firstTryCorrect: boolean; eventuallyCorrect: boolean } | null {
  if (!isRight && !screenMode) return null
  return { firstTryCorrect: isRight && !missedBefore, eventuallyCorrect: isRight }
}

/** 进学习页的只有没练过的词；复习词直接考。 */
export function recognitionStudyWords(words: Vocabulary[]): Vocabulary[] {
  return words.filter(word => !word.practiced)
}

/** 选项样式：选错过的选项保持 wrong；答对后正确项显示 correct。 */
export function recognitionOptionClass(
  index: number,
  wrongIndexes: number[],
  answered: boolean,
  options: QuizOption[],
  currentWordId: string | null | undefined
): string {
  if (wrongIndexes.indexOf(index) >= 0) return 'wrong'
  if (!answered) return ''
  const option = options[index]
  if (option != null && currentWordId != null && option.id === currentWordId) return 'correct'
  return ''
}

/** 答题回顾页例句：优先带中文翻译的 exampleItems，缺失时逐级降级。 */
export function recognitionExampleList(word: Vocabulary | null | undefined): WordExampleItem[] {
  if (word == null) return []
  const items = (word.exampleItems ?? []).filter(item => item.en.trim().length > 0)
  if (items.length > 0) return items
  if (word.examples != null && word.examples.length > 0) {
    return word.examples.filter(en => en.trim().length > 0).map(en => ({ en }))
  }
  if (word.example != null && word.example.trim().length > 0) {
    return [{ en: word.example }]
  }
  return []
}

/** 回顾页元信息标签：义项、CEFR、主题、内容类型。 */
export function recognitionReviewMeta(word: Vocabulary | null | undefined): string[] {
  if (word == null) return []
  const parts: string[] = []
  if (word.senseLabel != null && word.senseLabel.length > 0) parts.push(word.senseLabel)
  if (word.cefr != null && word.cefr.length > 0) parts.push(`CEFR ${word.cefr}`)
  if (word.topics != null && word.topics.length > 0) parts.push(word.topics.join(' / '))
  if (word.contentType != null && word.contentType.length > 0) parts.push(word.contentType)
  return parts
}

/** 组装成绩单行：词形、释义、对错、是否新学、分数。 */
export function buildRecognitionRoundRows(
  words: Vocabulary[],
  scoreById: Map<string, WordScoreSnapshot>,
  roundCorrect: Record<string, boolean>,
  newIds: Iterable<string>
): RecognitionRoundRow[] {
  const fresh = new Set(newIds)
  return words.map((word: Vocabulary) =>
    buildRoundReportRow(
      word,
      scoreById.get(word.id),
      roundCorrect[word.id] === true,
      fresh.has(word.id)
    )
  )
}

export interface RecognitionQueryInput {
  unit?: unknown
  count?: unknown
  auto?: unknown
  unitNo?: unknown
  unitTitle?: unknown
  book?: unknown
}

export interface RecognitionQueryState {
  unitCode: string
  sessionBookCode: string
  unitNo: number
  unitTitle: string
  autoStart: boolean
  unitCount: number | null
}

/** 解析页面启动参数：单元、本数（上限 100）、自动开始标记、词书编码。 */
export function parseRecognitionQuery(query: RecognitionQueryInput | null | undefined): RecognitionQueryState {
  const unit = String(query?.unit || '').trim()
  const count = Number(query?.count)
  const no = Number(query?.unitNo)
  const auto = String(query?.auto || '').trim()
  const autoStart = unit.length > 0 && (auto === '1' || auto === 'true')
  return {
    unitCode: unit,
    sessionBookCode: String(query?.book || '').trim(),
    unitNo: Number.isFinite(no) && no > 0 ? Math.floor(no) : 0,
    unitTitle: String(query?.unitTitle || '').trim(),
    autoStart,
    unitCount: Number.isFinite(count) && count > 0 ? Math.min(100, Math.floor(count)) : null
  }
}

export interface RecognitionUnitContext {
  unitCode: string
  unitNo: number
  unitTitle: string
}

/** 单元标签：第 N 单元 → 自定义标题 → 「单元学习」；非单元为空串。 */
export function recognitionUnitLabel(ctx: RecognitionUnitContext): string {
  if (ctx.unitCode.length === 0) return ''
  if (ctx.unitNo > 0) return `第${ctx.unitNo}单元`
  return ctx.unitTitle || '单元学习'
}

/** 导航栏标题：有单元时用单元标签，否则「认读练习」。 */
export function recognitionNavTitle(ctx: RecognitionUnitContext): string {
  const label = recognitionUnitLabel(ctx)
  return label.length > 0 ? label : '认读练习'
}

/**
 * 慢速音节音频的当前播放时间对应的音节序号。
 * 播放时间超过最后一个音节结束点时返回 -1（不再高亮）。
 */
export function syllableCueIndex(
  currentMs: number,
  cueStarts: number[],
  lastEndMs: number,
  syllableCount: number
): number {
  if (currentMs > lastEndMs) return -1
  let index = 0
  for (let i = 0; i < cueStarts.length; i++) {
    if (currentMs + 30 >= cueStarts[i]) index = i
  }
  return Math.min(index, Math.max(0, syllableCount - 1))
}
