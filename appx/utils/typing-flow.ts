import type { Vocabulary } from '@/types/learning'
import {
  buildRoundReportRow,
  type RoundReportRow,
  type WordScoreSnapshot
} from '@/utils/round-report'
import {
  spellModesForScore,
  type SpellCard,
  type SpellMode,
  type SpellWordResult
} from '@/utils/typing-session'

export const DEFAULT_ARTICLE_ID = 'builtin:pep-g3a-2024-u1'

export interface TypingQueryInput {
  lane?: unknown
  article?: unknown
  unit?: unknown
  count?: unknown
  unitNo?: unknown
  unitTitle?: unknown
  book?: unknown
  auto?: unknown
}

export interface TypingQueryState {
  lane: 'words' | 'article'
  articleId: string
  unitCode: string
  sessionBookCode: string
  unitCount: number
  unitNo: number
  unitTitle: string
  autoStart: boolean
}

/** 解析拼写页启动参数：短文入口优先，其余按单元 / 词书 / 自动开始解析。 */
export function parseTypingQuery(query: TypingQueryInput | null | undefined): TypingQueryState {
  const requestedLane = String(query?.lane || '')
  const articleId = String(query?.article || '')
  if (requestedLane === 'article' || articleId.length > 0) {
    return {
      lane: 'article',
      articleId: articleId.length > 0 ? articleId : DEFAULT_ARTICLE_ID,
      unitCode: '',
      sessionBookCode: '',
      unitCount: 20,
      unitNo: 0,
      unitTitle: '',
      autoStart: false,
      wordIds: []
    }
  }
  const unit = String(query?.unit || '').trim()
  const count = Number(query?.count)
  const no = Number(query?.unitNo)
  const auto = String(query?.auto || '').trim()
  // 指定词表（如周报里卡住的词），直接开始听写
  const wordIds = decodeURIComponent(String(query?.words || ''))
    .split(',')
    .map(id => id.trim())
    .filter(id => id.length > 0)
    .slice(0, 50)
  return {
    lane: 'words',
    articleId: '',
    unitCode: unit,
    sessionBookCode: String(query?.book || '').trim(),
    unitCount: Number.isFinite(count) && count > 0 ? Math.min(100, Math.floor(count)) : 20,
    unitNo: Number.isFinite(no) && no > 0 ? Math.floor(no) : 0,
    unitTitle: String(query?.unitTitle || '').trim(),
    autoStart: wordIds.length > 0 || (unit.length > 0 && (auto === '1' || auto === 'true')),
    wordIds
  }
}

export interface TypingUnitContext {
  unitCode: string
  unitNo: number
  unitTitle: string
}

/** 单元标签：第 N 单元 → 自定义标题 → 「单元拼写」；非单元为空串。 */
export function typingUnitLabel(ctx: TypingUnitContext): string {
  if (ctx.unitCode.length === 0) return ''
  if (ctx.unitNo > 0) return `第${ctx.unitNo}单元`
  return ctx.unitTitle || '单元拼写'
}

/** 导航栏标题：单元拼写页用单元标题，其余为「拼写练习」。 */
export function typingNavTitle(ctx: TypingUnitContext & { lane: 'words' | 'article' }): string {
  if (ctx.lane !== 'words' || ctx.unitCode.length === 0) return '拼写练习'
  if (ctx.unitNo > 0) return `第${ctx.unitNo}单元 · 拼写`
  return ctx.unitTitle || '单元拼写'
}

/** 进度百分比：当前步骤 +（已作答则再计一步），上限 100。 */
export function typingProgressPct(step: number, total: number, answered: boolean): number {
  const base = Math.max(1, total)
  return Math.min(100, Math.round(((step + (answered ? 1 : 0)) / base) * 100))
}

export function typingModeLabel(mode: SpellMode): string {
  if (mode === 'self') return '闪记'
  if (mode === 'recall') return '默写'
  if (mode === 'dictation') return '听写'
  return '跟写'
}

/** 默写 / 听写侧栏开关的样式类。 */
export function typingRailClass(
  mode: 'recall' | 'dictation',
  soundEnabled: boolean,
  examRecall: boolean,
  examDictation: boolean,
  activeMode: SpellMode
): string {
  const disabled = mode === 'dictation' && !soundEnabled
  const on = mode === 'recall' ? examRecall : examDictation && soundEnabled
  const currentOn = activeMode === mode
  return [
    'rail-tab',
    disabled ? 'is-disabled' : on ? 'is-on' : 'is-off',
    currentOn ? 'is-current' : ''
  ].join(' ')
}

/** 当前是否遮挡目标词形。 */
export function typingWordMasked(
  revealed: boolean,
  screenMode: boolean,
  mode: SpellMode,
  selfVisible: boolean
): boolean {
  if (revealed) return false
  if (screenMode) return true
  if (mode === 'follow') return false
  if (mode === 'self') return !selfVisible
  return true
}

export interface DropDictationResult {
  cards: SpellCard[]
  currentRemoved: boolean
}

/** 关闭听写后移除当前与后续的听写步骤；currentRemoved 表示当前卡被移除。 */
export function removeDictationCards(cards: SpellCard[], cardIndex: number): DropDictationResult {
  const future = cards.slice(cardIndex + 1).filter(card => card.mode !== 'dictation')
  const currentCard = cards[cardIndex]
  if (currentCard != null && currentCard.mode === 'dictation') {
    return { cards: cards.slice(0, cardIndex).concat(future), currentRemoved: true }
  }
  return { cards: cards.slice(0, cardIndex + 1).concat(future), currentRemoved: false }
}

export interface ExamToggleInput {
  cards: SpellCard[]
  cardIndex: number
  mode: 'recall' | 'dictation'
  examRecall: boolean
  examDictation: boolean
  words: Array<{ writeScore?: number }>
  activeMode?: SpellMode
}

/** 切换默写 / 听写开关后重排后续步骤：过滤被关闭的模式，必要时补回被开启的模式。 */
export function rebuildCardsForExamToggle(input: ExamToggleInput): SpellCard[] {
  const { cards, cardIndex, mode, examRecall, examDictation, words } = input
  const done = cards.slice(0, cardIndex + 1)
  let future = cards.slice(cardIndex + 1).filter(card => {
    if (card.mode === 'recall') return examRecall
    if (card.mode === 'dictation') return examDictation
    return true
  })
  const enabled = mode === 'recall' ? examRecall : examDictation
  if (enabled) {
    // 已完成的同模式卡（含当前卡）不能重复补；只补还没做过该模式且未来也没有的词。
    const covered = new Set<string>()
    for (const card of done.concat(future)) {
      if (card.mode === mode) covered.add(String(card.wordIndex))
    }
    const extra = words
      .map((word, wordIndex) => ({ wordIndex, mode, score: word.writeScore ?? 0 }))
      .filter(card => spellModesForScore(card.score).indexOf(mode) >= 0)
      .filter(card => !covered.has(String(card.wordIndex)))
      .map(card => ({ wordIndex: card.wordIndex, mode: card.mode }))
    future = future.concat(extra)
  }
  return done.concat(future)
}

/** 在后续步骤里找同一词的下一张卡；找不到返回 -1。 */
export function findNextCardForWord(
  cards: SpellCard[],
  cardIndex: number,
  wordIndex: number | undefined
): number {
  for (let i = cardIndex + 1; i < cards.length; i++) {
    if (cards[i].wordIndex === wordIndex) return i
  }
  return -1
}

/** 组装拼写成绩单行：对错来自 wordResults，是否新词按拼写分为 0 判断。 */
export function buildTypingRoundReportRows(
  words: Array<Pick<Vocabulary, 'id' | 'word' | 'display' | 'meaning'> & { writeScore?: number }>,
  scoreById: Map<string, WordScoreSnapshot>,
  wordResults: Record<string, SpellWordResult>
): RoundReportRow[] {
  return words.map(word => {
    const result = wordResults[word.id]
    return buildRoundReportRow(
      word,
      scoreById.get(word.id),
      result != null && result.correct,
      (word.writeScore ?? 0) === 0
    )
  })
}
