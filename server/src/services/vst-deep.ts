import { VST_EXAM_LISTS, VST_THEMES, type VstPool, type VstPoolWord, type VstThemeId } from '../data/vocabulary/vst-pool'
import {
  answerProbability,
  fitVocabulary,
  levelAt,
  openLevels,
  vstLevels,
  type VstAnswerInput,
  type VstDeepReport,
  type VstFit,
  type VstGroupStat,
  type VstLevel
} from './vst-logic'

/**
 * 深度测试：主题加测的出题和分类报告。
 *
 * 分类估计：先按全部作答拟合整体掌握曲线，再给每个分类估一个「偏移」δ（词数）：
 * 这一类里第 p 个词认识的概率＝整体曲线在 p − δ 处的值。δ 只由本类实际答过的题决定，
 * 先验以 0 为中心，题少时不会偏离整体水平太多。
 */

export const VST_THEME_QUESTIONS = 20
export const VST_DEEP_QUESTIONS = VST_THEME_QUESTIONS * VST_THEMES.length
/** 主题至少问这么多题才考虑提前收尾。 */
export const VST_THEME_MIN_QUESTIONS = 8
/** 主题报告 90% 区间宽度低于这个词数就提前收尾（比报告承诺的精度更紧，再问收益很小）。 */
const VST_THEME_STOP_WIDTH = 100

const SHIFT_PRIOR_SD = 1200
const SHIFTS = Array.from({ length: 25 }, (_, i) => -3000 + i * 250)
/** δ 明显大于/小于 0 的把握达到这个程度才说偏强/偏弱 */
const TREND_CONFIDENCE = 0.9

interface ShiftPosterior {
  weights: number[]
  mean: number
  sd: number
}

/** 分类偏移 δ 的后验（只由本类答过的题决定，先验 N(0, 1200²)）。 */
export function shiftPosterior(fit: VstFit, own: readonly VstAnswerInput[]): ShiftPosterior {
  const logs = SHIFTS.map(shift =>
    own.reduce(
      (sum, answer) =>
        sum + Math.log(answerProbability(fit.known(answer.position - shift), answer.outcome, fit.guess, fit.hit)),
      -(shift ** 2) / (2 * SHIFT_PRIOR_SD ** 2)
    )
  )
  const top = Math.max(...logs)
  const raw = logs.map(value => Math.exp(value - top))
  const z = raw.reduce((sum, value) => sum + value, 0)
  const weights = raw.map(value => value / z)
  let mean = 0
  let square = 0
  SHIFTS.forEach((shift, i) => {
    mean += weights[i] * shift
    square += weights[i] * shift * shift
  })
  return { weights, mean, sd: Math.sqrt(Math.max(0, square - mean * mean)) }
}

/** 主题报告 90% 区间宽度（认识词数口径）：宽度越小说明再多问对报告的改善越小。 */
function themeIntervalWidth(pool: VstPool, fit: VstFit, post: ShiftPosterior, theme: VstThemeId): number {
  const positions: number[] = []
  pool.words.forEach((word, position) => {
    if (word.theme === theme) positions.push(position)
  })
  const counts = SHIFTS.map(shift => positions.reduce((sum, p) => sum + fit.known(p - shift), 0))
  const quantile = (q: number) => {
    let sum = 0
    for (let i = 0; i < counts.length; i++) {
      sum += post.weights[i]
      if (sum >= q) return counts[i]
    }
    return counts[counts.length - 1]
  }
  return quantile(0.95) - quantile(0.05)
}

/** 这个主题还要不要继续加测：未满下限继续；已答够下限且报告区间已足够紧就提前收尾。 */
function themeNeedsMore(
  pool: VstPool,
  fit: VstFit,
  answers: readonly VstAnswerInput[],
  asked: readonly { theme: string; position: number }[],
  theme: VstThemeId
): boolean {
  const ownPositions = new Set(asked.filter(q => q.theme === theme).map(q => q.position))
  if (ownPositions.size >= VST_THEME_QUESTIONS) return false
  if (ownPositions.size < VST_THEME_MIN_QUESTIONS) return true
  const own = answers.filter(answer => ownPositions.has(answer.position))
  return themeIntervalWidth(pool, fit, shiftPosterior(fit, own), theme) > VST_THEME_STOP_WIDTH
}

/** 下一道主题题出在哪个主题、哪一层：各主题轮流，层选在会与不会的分界附近。 */
export function nextThemeSlot(
  pool: VstPool,
  answers: readonly VstAnswerInput[],
  asked: readonly { theme: string; position: number }[],
  usedWords: ReadonlySet<string>
): { theme: VstThemeId; level: VstLevel } | null {
  const fit = fitVocabulary(pool.words.length, answers)
  const themeCount = (id: string) => asked.filter(q => q.theme === id).length
  const levels = vstLevels(pool.words.length)
  const share = levels.map(level => fit.known((level.from + level.to) / 2 - 1))
  const answered = levels.map(() => 0)
  for (const answer of answers) answered[levelAt(pool.words.length, answer.position).band - 1] += 1
  const open = openLevels(levels, answered, share)
  const themes = VST_THEMES.filter(theme => themeNeedsMore(pool, fit, answers, asked, theme.id)).sort(
    (a, b) => themeCount(a.id) - themeCount(b.id)
  )
  for (const theme of themes) {
    let best: VstLevel | null = null
    let bestGain = 0
    for (const [h, level] of levels.entries()) {
      const words = pool.words.slice(level.from - 1, level.to)
      const available = words.filter(w => w.theme === theme.id && !usedWords.has(w.word)).length
      if (!available) continue
      const p = share[h]
      const already = asked.filter(
        q => q.theme === theme.id && q.position >= level.from - 1 && q.position < level.to
      ).length
      // 超出水平的层只在别处没有这个主题的词时才用
      const gain = ((Math.sqrt(available) * p * (1 - p)) / (1 + already)) * (open[h] ? 1 : 1e-6)
      if (gain > bestGain) {
        best = level
        bestGain = gain
      }
    }
    if (best) return { theme: theme.id, level: best }
  }
  return null
}

function groupStat(
  group: { id: string; label: string },
  pool: VstPool,
  answers: readonly VstAnswerInput[],
  fit: VstFit,
  member: (word: VstPoolWord) => boolean
): VstGroupStat {
  const positions: number[] = []
  pool.words.forEach((word, position) => {
    if (member(word)) positions.push(position)
  })
  const own = answers.filter(answer => member(pool.words[answer.position]))

  const { weights } = shiftPosterior(fit, own)
  const counts = SHIFTS.map(shift => positions.reduce((sum, p) => sum + fit.known(p - shift), 0))

  const known = counts.reduce((sum, count, i) => sum + count * weights[i], 0)
  const quantile = (q: number) => {
    let sum = 0
    for (let i = 0; i < counts.length; i++) {
      sum += weights[i]
      if (sum >= q) return counts[i]
    }
    return counts[counts.length - 1]
  }
  const stronger = SHIFTS.reduce((sum, shift, i) => sum + weights[i] * (shift > 0 ? 1 : shift === 0 ? 0.5 : 0), 0)

  return {
    id: group.id,
    label: group.label,
    size: positions.length,
    known: Math.round(known),
    low: Math.round(Math.min(quantile(0.05), known)),
    high: Math.round(Math.max(quantile(0.95), known)),
    asked: own.length,
    correct: own.filter(answer => answer.outcome === 'correct').length,
    trend: stronger >= TREND_CONFIDENCE ? 'strong' : stronger <= 1 - TREND_CONFIDENCE ? 'weak' : 'even'
  }
}

/** 只算课本里的词；按第一次出现算，后面阶段只含新增的词。 */
const STAGES = [
  { id: '1', label: '小学课本' },
  { id: '2', label: '初中课本新增' },
  { id: '3', label: '高中课本新增' }
]

/** 已问过的主题题（theme + 难度位置）。 */
export function themeAskedOf(pool: VstPool, questions: readonly { theme?: string; word: string }[]): { theme: string; position: number }[] {
  return questions.flatMap(q =>
    q.theme ? [{ theme: q.theme, position: pool.positions.get(q.word) ?? 0 }] : []
  )
}

/** 深度测试剩余题数上界：未提前收尾的主题按 20 题算，已提前收尾的不计。 */
export function deepRemainingUpperBound(
  pool: VstPool,
  answers: readonly VstAnswerInput[],
  asked: readonly { theme: string; position: number }[]
): number {
  const fit = fitVocabulary(pool.words.length, answers)
  let remaining = 0
  for (const theme of VST_THEMES) {
    const count = asked.filter(q => q.theme === theme.id).length
    if (count >= VST_THEME_QUESTIONS) continue
    if (count >= VST_THEME_MIN_QUESTIONS && !themeNeedsMore(pool, fit, answers, asked, theme.id)) continue
    remaining += VST_THEME_QUESTIONS - count
  }
  return remaining
}

/** withThemes：做过主题加测才给主题结果。 */
export function buildDeepReport(
  pool: VstPool,
  answers: readonly VstAnswerInput[],
  withThemes = true
): VstDeepReport {
  const fit = fitVocabulary(pool.words.length, answers)
  const stat = (group: { id: string; label: string }, member: (word: VstPoolWord) => boolean) =>
    groupStat(group, pool, answers, fit, member)

  const lists = VST_EXAM_LISTS.map(list => stat({ id: list.code, label: list.label }, w => w.lists.includes(list.code)))
  const next = lists.find(list => list.size > 0 && list.known / list.size < 0.9)
  return {
    stages: STAGES.map(stage => stat(stage, w => w.textbook === Number(stage.id))),
    lists,
    themes: withThemes
      ? VST_THEMES.map(theme => stat({ id: theme.id, label: theme.label }, w => w.theme === theme.id))
      : [],
    nextBook: next ? { code: next.id, label: next.label } : null
  }
}
