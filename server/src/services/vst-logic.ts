import type { VstPoolWord } from '../data/vocabulary/vst-pool'

/**
 * 词汇量测试纯逻辑（无 DB / 无 fs，随机源注入 rnd，便于单测）：
 * 估词汇量、决定下一题出在哪个难度层、组题。
 *
 * 模型：题库按难度排序，学生认识第 p 个词的概率＝floor + (1 − floor) / (1 + e^((p − mid) / spread))。
 * floor 是「额外认识率」，让懂一批领域难词的学生不被少算。
 * 作答分三种：答对、答错、不认识。不认识的词他可能去猜（概率 guess），猜中的概率 hit。
 * mid、spread、floor、guess、hit 都不知道，在网格上算后验；词汇量＝各位置认识概率之和的后验期望。
 * 因此猜对一两题不会把分数抬高几百词，爱猜的学生也会被识别出来。
 */

export type VstMode = 'listening' | 'reading'
/** normal＝只估词汇量；deep＝再按主题加测，出分阶段、考试词表和主题报告。 */
export type VstFlow = 'normal' | 'deep'
export type VstOutcome = 'correct' | 'wrong' | 'unknown'

export const VST_OPTION_COUNT = 4
/** 作答时选「不认识」提交的选项下标。 */
export const VST_DONT_KNOW = -1
/** 估词汇量部分：答够最少题数且估计标准差不超过 VST_STOP_SD 个词就结束。 */
export const VST_MIN_QUESTIONS = 30
export const VST_MAX_QUESTIONS = 80
export const VST_STOP_SD = 400
/** 估出的词汇量不到这个数时不做主题加测：分主题看强弱没有意义。 */
export const VST_DEEP_MIN_SCORE = 1500
/** 开头从易到难试探时，连续这么多层一题都没答对，就不再往更难的层试。 */
const PROBE_STOP_LEVELS = 2
/** 估计认识不到这个比例的层超出了学生水平：不出比它更难的层，它自己最多问 BEYOND_QUESTIONS 题。 */
const BEYOND_SHARE = 0.2
const BEYOND_QUESTIONS = 5
/** 起点比当前估计词汇量高这么多的层不出题（高分学生保留更深的探测空间）。 */
const BEYOND_ESTIMATE = 5000

/** 难度层分界（词数）。出题和报告按层走，低段分得更细。 */
const LEVEL_EDGES = [0, 500, 1000, 1500, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 11000]

export interface VstLevel {
  /** 层号，从 1 开始 */
  band: number
  /** 这一层的难度名次范围（从 1 开始，含两端） */
  from: number
  to: number
  size: number
}

export function vstLevels(total: number): VstLevel[] {
  const edges = [...LEVEL_EDGES.filter(edge => edge < total), total]
  return edges.slice(0, -1).map((start, i) => ({
    band: i + 1,
    from: start + 1,
    to: edges[i + 1],
    size: edges[i + 1] - start
  }))
}

export function levelAt(total: number, position: number): VstLevel {
  const levels = vstLevels(total)
  return levels.find(level => position < level.to) ?? levels[levels.length - 1]
}

export interface VstBandStat extends VstLevel {
  asked: number
  correct: number
  /** 这一层估计认识的比例，4 位小数 */
  acc: number
  /** 这一层估计认识的词数 */
  contribution: number
}

export interface VstRadar {
  /** 估计词汇量＝Σ contribution */
  score: number
  /** 九成把握的区间 */
  low: number
  high: number
  bands: VstBandStat[]
  /** 深度测试完成后才有 */
  deep?: VstDeepReport
}

export type VstTrend = 'strong' | 'even' | 'weak'

export interface VstGroupStat {
  id: string
  label: string
  /** 题库里这一类的词数 */
  size: number
  /** 估计认识的词数和九成区间 */
  known: number
  low: number
  high: number
  asked: number
  correct: number
  /** 相对本人整体水平偏强、持平还是偏弱 */
  trend: VstTrend
}

export interface VstDeepReport {
  stages: VstGroupStat[]
  lists: VstGroupStat[]
  themes: VstGroupStat[]
  /** 建议下一步学的词书；各考试词表都掌握九成以上时为 null */
  nextBook: { code: string; label: string } | null
}

export interface VstAnswerInput {
  /** 词在题库里的难度位置（从 0 开始） */
  position: number
  outcome: VstOutcome
}

const SLIP = 0.06
const SPREADS = [300, 700, 1200, 2000, 3000]
const GUESS_RATES = [0.05, 0.3, 0.6, 0.95]
const HIT_RATES = [0.26, 0.35, 0.45]
/** 额外认识率：和难度无关也认识的比例（兴趣领域的难词），多数人接近 0；基准词汇量 >1500 时沿用。 */
const FLOORS = [
  { floor: 0, prior: 0.7 },
  { floor: 0.04, prior: 0.2 },
  { floor: 0.08, prior: 0.1 }
]
/** 模型可调参数（离线实验用；不传时使用 DEFAULT_FLOOR_TIERS）。 */
export interface VstFloorOption {
  floor: number
  prior: number
}
export interface VstFloorTier {
  /** 无 floor 基准词汇量 ≤ maxBaseSize 时使用这组 floor 先验 */
  maxBaseSize: number
  floors: readonly VstFloorOption[]
}
export interface VstModelOptions {
  floors?: readonly VstFloorOption[]
  /** 按能力高低分段设置 floor 先验（低词汇量更不容易出现“额外认识”） */
  floorsByBaseSize?: readonly VstFloorTier[]
  /** 起点比当前估计词汇量高这么多词以内的层才出题（默认 BEYOND_ESTIMATE） */
  beyondEstimate?: number
  /** 层选择策略：gain＝方差近似公式（默认，实测比贪心方差最小化更稳）；variance＝答一题后期望后验标准差最小 */
  select?: 'variance' | 'gain'
  /** 热启动：从这一层开始试探（之前测过、分数在这个层的学生不用再从头问） */
  startBand?: number
  /** 热启动：上一次成绩的弱先验（曲线权重乘 N(mean, sd²)） */
  midPrior?: { mean: number; sd: number }
}
/** 低词汇量更容易被非零 floor 先验抬高；按无 floor 基准词汇量分档压低额外认识率先验。 */
const DEFAULT_FLOOR_TIERS: readonly VstFloorTier[] = [
  {
    maxBaseSize: 1000,
    floors: [
      { floor: 0, prior: 0.95 },
      { floor: 0.02, prior: 0.04 },
      { floor: 0.05, prior: 0.01 }
    ]
  },
  {
    maxBaseSize: 1500,
    floors: [
      { floor: 0, prior: 0.85 },
      { floor: 0.03, prior: 0.1 },
      { floor: 0.06, prior: 0.05 }
    ]
  },
  { maxBaseSize: Number.POSITIVE_INFINITY, floors: FLOORS }
]
const MID_STEP = 150
const LEVEL_SAMPLES = 20

/** 一条掌握曲线 (mid, spread, floor)；猜测习惯另算，曲线部分只需算一次。 */
interface Curve {
  mid: number
  spread: number
  floor: number
  prior: number
  /** 各层认识比例 */
  levelMeans: number[]
  /** 这条曲线对应的词汇量 */
  size: number
}

const STYLES = GUESS_RATES.flatMap(guess => HIT_RATES.map(hit => ({ guess, hit })))

const known = (position: number, mid: number, spread: number) => 1 / (1 + Math.exp((position + 0.5 - mid) / spread))

const gridCache = new Map<string, Curve[]>()

function floorsKey(floors: readonly VstFloorOption[] | undefined): string {
  return floors?.length ? floors.map(item => `${item.floor}:${item.prior}`).join(',') : 'default'
}

function modelKey(options?: VstModelOptions): string {
  const prior = options?.midPrior ? `|prior:${options.midPrior.mean}:${options.midPrior.sd}` : ''
  if (options?.floorsByBaseSize?.length) {
    return 'tiers:' + options.floorsByBaseSize.map(tier => `${tier.maxBaseSize}[${floorsKey(tier.floors)}]`).join(';') + prior
  }
  if (options?.floors?.length) return 'floors:' + floorsKey(options.floors) + prior
  return 'tiers:default' + prior
}

function floorsForBaseSize(baseSize: number, options?: VstModelOptions): readonly VstFloorOption[] {
  if (options?.floorsByBaseSize?.length) {
    for (const tier of options.floorsByBaseSize) {
      if (baseSize <= tier.maxBaseSize) return tier.floors
    }
    return options.floorsByBaseSize[options.floorsByBaseSize.length - 1].floors
  }
  if (options?.floors?.length) return options.floors
  for (const tier of DEFAULT_FLOOR_TIERS) {
    if (baseSize <= tier.maxBaseSize) return tier.floors
  }
  return FLOORS
}

function curvesFor(total: number, options?: VstModelOptions): Curve[] {
  const cacheKey = `${total}|${modelKey(options)}`
  const cached = gridCache.get(cacheKey)
  if (cached) return cached
  const levels = vstLevels(total)
  const curves: Curve[] = []
  for (let mid = -1000; mid <= total + 1500; mid += MID_STEP) {
    for (const spread of SPREADS) {
      const levelMeans = levels.map(level => {
        let sum = 0
        for (let i = 0; i < LEVEL_SAMPLES; i++) {
          sum += known(level.from - 1 + ((i + 0.5) * level.size) / LEVEL_SAMPLES - 0.5, mid, spread)
        }
        return sum / LEVEL_SAMPLES
      })
      const baseSize = levels.reduce((sum, level, i) => sum + level.size * levelMeans[i], 0)
      for (const { floor, prior } of floorsForBaseSize(baseSize, options)) {
        const means = levelMeans.map(mean => floor + (1 - floor) * mean)
        const size = levels.reduce((sum, level, i) => sum + level.size * means[i], 0)
        // 热启动弱先验：上一次成绩 N(mean, sd²) 乘到曲线先验上（sd 大，只做温和引导）
        const midPrior = options?.midPrior
        const scaledPrior = midPrior ? prior * Math.exp(-((size - midPrior.mean) ** 2) / (2 * midPrior.sd ** 2)) : prior
        curves.push({ mid, spread, floor, prior: scaledPrior, levelMeans: means, size })
      }
    }
  }
  gridCache.set(cacheKey, curves)
  return curves
}

/** 后验：每条曲线的权重（对猜测习惯求和），以及猜测概率和猜中率的期望。 */
function posteriorOf(curves: Curve[], answers: readonly VstAnswerInput[]) {
  const logs = new Float64Array(curves.length * STYLES.length)
  let top = -Infinity
  curves.forEach((curve, c) => {
    const probs = answers.map(a => curve.floor + (1 - curve.floor) * known(a.position, curve.mid, curve.spread))
    STYLES.forEach(({ guess, hit }, s) => {
      let sum = Math.log(curve.prior)
      for (let i = 0; i < answers.length; i++) sum += Math.log(answerProbability(probs[i], answers[i].outcome, guess, hit))
      logs[c * STYLES.length + s] = sum
      if (sum > top) top = sum
    })
  })
  const weights = new Float64Array(curves.length)
  let z = 0
  let guess = 0
  let hit = 0
  for (let i = 0; i < logs.length; i++) {
    const value = Math.exp(logs[i] - top)
    weights[Math.floor(i / STYLES.length)] += value
    z += value
    guess += value * STYLES[i % STYLES.length].guess
    hit += value * STYLES[i % STYLES.length].hit
  }
  for (let c = 0; c < weights.length; c++) weights[c] /= z
  return { weights, guess: guess / z, hit: hit / z }
}

const CURVE_STEP = 100
const CURVE_MARGIN = 3200

export interface VstFit {
  /** 认识难度位置 p 的词的后验平均概率 */
  known: (position: number) => number
  guess: number
  hit: number
}

/** 整体掌握曲线，深度报告在它的基础上按分类修正。 */
export function fitVocabulary(
  total: number,
  answers: readonly VstAnswerInput[],
  options?: VstModelOptions
): VstFit {
  const curves = curvesFor(total, options)
  const { weights, guess, hit } = posteriorOf(curves, answers)
  const points: number[] = []
  for (let p = -CURVE_MARGIN; p <= total + CURVE_MARGIN; p += CURVE_STEP) {
    let value = 0
    curves.forEach((curve, c) => {
      if (weights[c] < 1e-6) return
      value += weights[c] * (curve.floor + (1 - curve.floor) * known(p, curve.mid, curve.spread))
    })
    points.push(value)
  }
  return {
    guess,
    hit,
    known: position => {
      const x = Math.min(points.length - 1.001, Math.max(0, (position + CURVE_MARGIN) / CURVE_STEP))
      const i = Math.floor(x)
      return points[i] + (points[i + 1] - points[i]) * (x - i)
    }
  }
}

/** 一题在给定认识概率下各种作答的概率。 */
export function answerProbability(k: number, outcome: VstOutcome, guess: number, hit: number): number {
  if (outcome === 'correct') return k * (1 - SLIP) + (1 - k) * guess * hit
  if (outcome === 'wrong') return k * SLIP + (1 - k) * guess * (1 - hit)
  return (1 - k) * (1 - guess) + 1e-4
}

/**
 * 哪些层还值得出题。asked 是各层已答题数，share 是各层估计认识的比例（越难越低）。
 * 第一个问过两题、估计认识不到两成的层是上限；比当前估计词汇量高太多的层也不出。
 */
export function openLevels(
  levels: readonly VstLevel[],
  asked: readonly number[],
  share: readonly number[],
  beyondEstimate = BEYOND_ESTIMATE
): boolean[] {
  const estimate = levels.reduce((sum, level, h) => sum + level.size * share[h], 0)
  const top = share.findIndex((p, h) => asked[h] >= 2 && p <= BEYOND_SHARE)
  return levels.map(
    (level, h) =>
      (top < 0 || h <= top) &&
      !(share[h] <= BEYOND_SHARE && asked[h] >= BEYOND_QUESTIONS) &&
      level.from - 1 < estimate + beyondEstimate
  )
}

/**
 * 在 band 再答一题的期望后验标准差：对三种作答结果（对/错/不认识）按当前概率加权，
 * 各自用加权曲线矩算条件标准差。比 gain 近似公式更贴近真实误差。
 */
function expectedSdAfterBand(
  curves: readonly Curve[],
  weights: Float64Array,
  band: number,
  guess: number,
  hit: number
): number {
  const sums: Array<[number, number, number]> = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  let total = 0
  curves.forEach((curve, c) => {
    const w = weights[c]
    if (w < 1e-6) return
    const p = curve.levelMeans[band]
    const outcomes = [
      p * (1 - SLIP) + (1 - p) * guess * hit,
      p * SLIP + (1 - p) * guess * (1 - hit),
      (1 - p) * (1 - guess)
    ]
    total += w
    outcomes.forEach((po, o) => {
      sums[o][0] += w * po
      sums[o][1] += w * po * curve.size
      sums[o][2] += w * po * curve.size * curve.size
    })
  })
  let expected = 0
  for (const [wSum, wMean, wSquare] of sums) {
    if (wSum < 1e-9) continue
    const mean = wMean / wSum
    const sd = Math.sqrt(Math.max(0, wSquare / wSum - mean * mean))
    expected += (wSum / total) * sd
  }
  return expected
}

/**
 * 下一题出在哪一层：先每层各问一题（从易到难，连续几层全没答对就停止试探），
 * 之后在问过且还值得出题的层里挑信息量最大的层。
 * variance＝期望后验标准差最小（题目集中在会与不会的分界附近）；gain＝旧方差近似公式。
 */
function pickLevel(
  curves: readonly Curve[],
  weights: Float64Array,
  guess: number,
  hit: number,
  levels: VstLevel[],
  asked: number[],
  correct: number[],
  means: number[],
  beyondEstimate?: number,
  select: 'variance' | 'gain' = 'gain',
  startBand = 1
): VstLevel {
  const open = openLevels(levels, asked, means, beyondEstimate)
  // 热启动：startBand 之前的层视为已试探过，从 startBand 开始找没问过的层
  let untouched = -1
  for (let h = startBand - 1; h < levels.length; h++) {
    if (asked[h] === 0) {
      untouched = h
      break
    }
  }
  const tooHard =
    untouched >= startBand - 1 + PROBE_STOP_LEVELS &&
    correct.slice(untouched - PROBE_STOP_LEVELS, untouched).every(n => n === 0)
  // 一题未答时估计为 0，openLevels 的探测上限会把热启动层关掉：此阶段不受上限约束
  const freshStart = asked.every(n => n === 0)
  if (untouched >= 0 && !tooHard && (open[untouched] || freshStart)) return levels[untouched]
  let best = 0
  let bestValue = select === 'variance' ? Infinity : -1
  levels.forEach((level, h) => {
    if (!asked[h] || !open[h]) return
    const value =
      select === 'variance'
        ? expectedSdAfterBand(curves, weights, h, guess, hit)
        : (level.size ** 2 * Math.min(0.98, Math.max(0.02, means[h])) * (1 - Math.min(0.98, Math.max(0.02, means[h])))) /
          (asked[h] * (asked[h] + 1))
    if ((select === 'variance' && value < bestValue) || (select === 'gain' && value > bestValue)) {
      best = h
      bestValue = value
    }
  })
  return levels[best]
}

export interface VstAssessment {
  radar: VstRadar
  /** 词汇量估计的标准差 */
  sd: number
  nextLevel: VstLevel
}

/** 按全部作答估词汇量和各层掌握情况，并给出下一题的难度层。没有作答时记 0。 */
export function assessVocabulary(
  total: number,
  answers: readonly VstAnswerInput[],
  options?: VstModelOptions
): VstAssessment {
  const levels = vstLevels(total)
  const curves = curvesFor(total, options)
  const posterior = answers.length ? posteriorOf(curves, answers) : null
  const weights = posterior?.weights ?? null

  const means = levels.map(() => 0)
  let mean = 0
  let square = 0
  if (weights) {
    curves.forEach((curve, c) => {
      const weight = weights[c]
      mean += weight * curve.size
      square += weight * curve.size ** 2
      for (let h = 0; h < levels.length; h++) means[h] += weight * curve.levelMeans[h]
    })
  }

  const asked = levels.map(() => 0)
  const correct = levels.map(() => 0)
  for (const answer of answers) {
    const h = levelAt(total, answer.position).band - 1
    asked[h] += 1
    if (answer.outcome === 'correct') correct[h] += 1
  }
  const bands = levels.map((level, h) => ({
    ...level,
    asked: asked[h],
    correct: correct[h],
    acc: Math.round(means[h] * 10000) / 10000,
    contribution: Math.round(level.size * means[h])
  }))
  const score = bands.reduce((sum, band) => sum + band.contribution, 0)

  const sorted = weights
    ? curves.map((curve, c) => [curve.size, weights[c]] as const).sort((a, b) => a[0] - b[0])
    : []
  const quantile = (q: number) => {
    let sum = 0
    for (const [size, weight] of sorted) {
      sum += weight
      if (sum >= q) return size
    }
    return score
  }

  return {
    radar: {
      score,
      low: Math.round(Math.min(quantile(0.05), score)),
      high: Math.round(Math.max(quantile(0.95), score)),
      bands
    },
    sd: weights ? Math.sqrt(Math.max(0, square - mean * mean)) : total,
    nextLevel: pickLevel(
      curves,
      weights ?? new Float64Array(curves.length),
      posterior?.guess ?? 0,
      posterior?.hit ?? 0,
      levels,
      asked,
      correct,
      means,
      options?.beyondEstimate,
      options?.select,
      options?.startBand
    )
  }
}
/** 估词汇量部分是否够了。 */
export function isEstimateDone(asked: number, sd: number): boolean {
  return asked >= VST_MAX_QUESTIONS || (asked >= VST_MIN_QUESTIONS && sd <= VST_STOP_SD)
}

export interface VstQuestion {
  /** 会话内题序（0 起） */
  index: number
  /** 难度层号 */
  band: number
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
  /** 主题加测题的主题 id；估词汇量部分没有 */
  theme?: string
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
    audio: question.audio,
    ...(question.theme ? { theme: question.theme } : {})
  }
}

/** 已完成会话的报告视图：带回正确中文释义，供错题列表显示。 */
export function toRevealedQuestionView(question: VstQuestion): VstQuestionView {
  return {
    ...toQuestionView(question),
    meaningZh: question.meaningZh
  }
}

/** 会话 answers Json 里的单条作答记录。 */
export interface VstAnswerRecord {
  index: number
  word: string
  wordId: string
  band: number
  /** VST_DONT_KNOW 表示「不认识」 */
  optionIndex: number
  correctOption: number
  isCorrect: boolean
}

export function outcomeOf(record: Pick<VstAnswerRecord, 'optionIndex' | 'isCorrect'>): VstOutcome {
  if (record.optionIndex === VST_DONT_KNOW) return 'unknown'
  return record.isCorrect ? 'correct' : 'wrong'
}

/** 会话里记的是单词，估分需要它在题库里的难度位置；题库里已删掉的词不计。 */
export function answerInputs(
  positions: ReadonlyMap<string, number>,
  answers: readonly VstAnswerRecord[]
): VstAnswerInput[] {
  return answers.flatMap(answer => {
    const position = positions.get(answer.word)
    return position === undefined ? [] : [{ position, outcome: outcomeOf(answer) }]
  })
}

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
 * 从同一难度层选 count 个干扰词：优先同词性类，
 * 要求词不同且中文义不同（防重复释义泄题）；不足时任意词性兜底。
 */
export function pickDistractors(
  candidates: readonly VstPoolWord[],
  target: VstPoolWord,
  count: number,
  rnd: () => number
): VstPoolWord[] {
  const usedWords = new Set<string>([target.word])
  const usedMeanings = new Set<string>([target.meaningZh])
  const picked: VstPoolWord[] = []
  const tiers: Array<(w: VstPoolWord) => boolean> = [
    w => w.posClasses.some(c => target.posClasses.includes(c)),
    () => true
  ]
  for (const match of tiers) {
    const matching = shuffled(
      candidates.filter(w => !usedWords.has(w.word) && !usedMeanings.has(w.meaningZh) && match(w)),
      rnd
    )
    for (const w of matching) {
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
  input: { index: number; band: number; target: VstPoolWord; wordId: string },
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
