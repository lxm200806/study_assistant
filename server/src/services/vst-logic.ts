import {
  VST_BANDS,
  type VstBand,
  type VstPool,
  type VstPoolWord
} from '../data/vocabulary/vst-pool'

/**
 * VST 纯逻辑（无 DB / 无 fs，随机源注入 rnd，便于单测）：
 * 抽题、干扰项、选项组装、CAT 升降带、分带估分。
 *
 * 估分＝Σ(带词数 × 该带答对率)（方案 §4.3）：
 * - 已答带：Laplace 平滑 (correct+0.5)/(asked+1)，避免 8/8＝100% 的过自信；
 * - 未答带（仅 CAT 可能出现；CAT 已答带连续）：
 *   低于最低已答带 → 1.0（单调性假设：难的都会了，易的默认会）；
 *   高于最高已答带 → 0（没有更难带答对的记录 → 按不会算；
 *   两连错停在 band3 的人不应白拿 band4/5 的词数）。
 * logistic 拟合 P(known) 是后续可选精化，v1 用此分段插值。
 */

export type VstMode = 'listening' | 'reading'
export type VstFlow = 'classic' | 'cat'

export interface VstQuestion {
  /** 会话内题序（0 起） */
  index: number
  band: VstBand
  word: string
  /** zy_cf_vocabulary 行 id（TrainingRecord/VocabularyStat 落库用） */
  wordId: string
  /** 正确中文释义（= options[correctOption]） */
  meaningZh: string
  /** 4 个中文义选项（已洗牌） */
  options: string[]
  correctOption: number
  /** 真人音频相对路径；null → 客户端 TTS（听力模式） */
  audio: string | null
}

/** 客户端题目视图：剥掉 correctOption 与 meaningZh（防提前看答案；作答响应才揭示正确释义）。 */
export type VstQuestionView = Omit<VstQuestion, 'correctOption' | 'meaningZh'> & {
  /** 只有已完成的报告会话才下发；作答中不下发，避免直接对照选项选出答案。 */
  meaningZh?: string
}

export function toQuestionView(question: VstQuestion): VstQuestionView {
  return {
    index: question.index,
    band: question.band,
    word: question.word,
    wordId: question.wordId,
    options: question.options,
    audio: question.audio
  }
}

/** 已完成会话的报告视图：带回正确中文释义，供错题列表显示。 */
export function toRevealedQuestionView(question: VstQuestion): VstQuestionView {
  return {
    ...toQuestionView(question),
    meaningZh: question.meaningZh
  }
}

export interface VstBandStat {
  band: VstBand
  /** 带词数（池分母） */
  size: number
  asked: number
  correct: number
  /** 答对率（Laplace 平滑 / 单调性插值），4 位小数 */
  acc: number
  /** size × acc */
  contribution: number
}

export interface VstRadar {
  /** Σ contribution＝总词汇量估计 */
  score: number
  bands: VstBandStat[]
}

/** 估分输入（每道已答题的带 + 对错）。 */
export interface VstAnswerInput {
  band: VstBand
  isCorrect: boolean
}

/** 会话 answers Json 里的单条作答记录。 */
export interface VstAnswerRecord {
  index: number
  word: string
  wordId: string
  band: VstBand
  optionIndex: number
  correctOption: number
  isCorrect: boolean
}

export const VST_OPTION_COUNT = 4
export const VST_CLASSIC_PER_BAND = 8
export const VST_CLASSIC_QUESTIONS = VST_CLASSIC_PER_BAND * VST_BANDS.length
export const VST_CAT_START_BAND: VstBand = 3
export const VST_CAT_MAX_QUESTIONS = 30
export const VST_CAT_WRONG_STOP = 2

/** Fisher–Yates（rnd 注入：生产 Math.random，测试 seeded）。 */
export function shuffled<T>(items: readonly T[], rnd: () => number): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    const tmp = out[i]
    out[i] = out[j]
    out[j] = tmp
  }
  return out
}

/**
 * 同带选 count 个干扰词：优先同词性类（∩ 目标词 posClasses），
 * 要求词不同且中文义不同（防重复释义泄题）；不足时同带任意词性兜底。
 */
export function pickDistractors(
  pool: VstPool,
  band: VstBand,
  target: VstPoolWord,
  count: number,
  rnd: () => number
): VstPoolWord[] {
  const list = pool.words[band]
  const usedWords = new Set<string>([target.word])
  const usedMeanings = new Set<string>([target.meaningZh])
  const picked: VstPoolWord[] = []
  const tiers: Array<(w: VstPoolWord) => boolean> = [
    w => w.posClasses.some(c => target.posClasses.includes(c)),
    () => true
  ]
  for (const match of tiers) {
    const candidates = shuffled(
      list.filter(w => !usedWords.has(w.word) && !usedMeanings.has(w.meaningZh) && match(w)),
      rnd
    )
    for (const w of candidates) {
      if (picked.length >= count) break
      picked.push(w)
      usedWords.add(w.word)
      usedMeanings.add(w.meaningZh)
    }
    if (picked.length >= count) break
  }
  return picked
}

/** 组装题目：正确释义 + count 个干扰释义洗牌成 4 选 1。 */
export function assembleQuestion(
  input: { index: number; band: VstBand; target: VstPoolWord; wordId: string },
  distractors: readonly VstPoolWord[],
  rnd: () => number
): VstQuestion {
  const options = shuffled(
    [input.target.meaningZh, ...distractors.map(d => d.meaningZh)],
    rnd
  )
  return {
    index: input.index,
    band: input.band,
    word: input.target.word,
    wordId: input.wordId,
    meaningZh: input.target.meaningZh,
    options,
    correctOption: options.indexOf(input.target.meaningZh),
    audio: input.target.audio
  }
}

/** CAT 升降带：对→升 1（封顶 5），错→降 1（保底 1）。 */
export function nextCatBand(band: VstBand, isCorrect: boolean): VstBand {
  const next = isCorrect ? band + 1 : band - 1
  if (next < 1) return 1
  if (next > 5) return 5
  return next as VstBand
}

/** 分带估分（雷达图 + 总词汇量）。 */
export function estimateRadar(pool: VstPool, answers: readonly VstAnswerInput[]): VstRadar {
  const byBand = new Map<VstBand, { asked: number; correct: number }>()
  for (const a of answers) {
    const rec = byBand.get(a.band) || { asked: 0, correct: 0 }
    rec.asked++
    if (a.isCorrect) rec.correct++
    byBand.set(a.band, rec)
  }
  const askedBands = VST_BANDS.filter(b => (byBand.get(b)?.asked || 0) > 0)
  const minAsked = askedBands.length ? askedBands[0] : null
  let score = 0
  const bands: VstBandStat[] = VST_BANDS.map(band => {
    const size = pool.bandSizes[band]
    const rec = byBand.get(band)
    let acc: number
    if (rec && rec.asked > 0) {
      acc = (rec.correct + 0.5) / (rec.asked + 1)
    } else if (minAsked !== null && band < minAsked) {
      acc = 1
    } else {
      acc = 0
    }
    acc = Math.round(acc * 10000) / 10000
    const contribution = Math.round(size * acc)
    score += contribution
    return { band, size, asked: rec?.asked ?? 0, correct: rec?.correct ?? 0, acc, contribution }
  })
  return { score, bands }
}