import { Prisma } from '@prisma/client'
import { loadVstPool, type VstPool } from '../data/vocabulary/vst-pool'
import prisma from '../prisma/client'
import {
  VST_MAX_QUESTIONS,
  VST_DEEP_MIN_SCORE,
  VST_DONT_KNOW,
  VST_OPTION_COUNT,
  answerInputs,
  assembleQuestion,
  assessVocabulary,
  isEstimateDone,
  levelAt,
  pickDistractors,
  shuffled,
  type VstAnswerRecord,
  type VstFlow,
  type VstLevel,
  type VstMode,
  type VstModelOptions,
  type VstQuestion,
  type VstRadar
} from './vst-logic'
import { VST_DEEP_QUESTIONS, buildDeepReport, deepRemainingUpperBound, nextThemeSlot, themeAskedOf } from './vst-deep'

/**
 * 词汇量测试服务：
 * - startVstSession：开会话并抽第一题，之后每答一题抽下一题；
 * - recordVstAnswer：判分 → TrainingRecord(type='vst') ＋ VocabularyStat(type='vst')
 *   轻量落库（无 FSRS 字段，复习队列按 TRAINING_TYPES 过滤不受影响）；
 *   先估词汇量（估得够准就停），深度测试再按主题加测（估分太低则跳过），完成时出分类报告；
 *   做完普通测试可以接着做深度测试，已答的题带过去不重做；
 * - getVstSession：会话全量（题序 + 作答 + 估分）。
 *
 * wordId 解析：抽中的词按 word 原文查 zy_cf_vocabulary（senseKey '' 优先）；
 * 查不到（理论上池 100% 在库）→ 换同层下一候选重抽。
 */
export interface VstStartDto {
  mode: VstMode
  flow: VstFlow
  /** 从哪次普通测试接着做深度测试 */
  fromSessionId?: string
}

export interface VstAnswerDto {
  /** 必须等于 answeredCount（顺序作答） */
  index: number
  optionIndex: number
}

export type VstSessionStatus = 'active' | 'completed' | 'abandoned'

export interface VstSessionRecord {
  id: string
  learnerId: string
  mode: VstMode
  flow: VstFlow
  status: VstSessionStatus
  total: number
  currentBand: number
  answeredCount: number
  questions: VstQuestion[]
  answers: VstAnswerRecord[]
  score: number
  radar: VstRadar
  finishedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export interface VstSessionSummary {
  id: string
  mode: VstMode
  flow: VstFlow
  status: VstSessionStatus
  total: number
  answeredCount: number
  correctCount: number
  score: number
  createdAt: Date
  finishedAt: Date | null
}

export interface ListVstSessionsOptions {
  status?: VstSessionStatus
  limit?: number
}

export interface VstAnswerResult {
  index: number
  word: string
  band: number
  isCorrect: boolean
  optionIndex: number
  correctOption: number
  correctMeaning: string
  answeredCount: number
  total: number
  currentBand: number
  finished: boolean
  /** 未结束时抽出的下一题 */
  nextQuestion: VstQuestion | null
  score: number | null
  radar: VstRadar | null
}

export class VstSessionNotFoundError extends Error {
  constructor() {
    super('测试会话不存在')
    this.name = 'VstSessionNotFoundError'
  }
}

export class VstAnswerConflictError extends Error {
  constructor(message = '答题进度不一致，请刷新重试') {
    super(message)
    this.name = 'VstAnswerConflictError'
  }
}

export class VstDrawError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'VstDrawError'
  }
}

/** 按 word 原文解析 Vocabulary 行 id（senseKey '' 默认义优先）。 */
async function resolveWordIds(words: readonly string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  const unique = [...new Set(words)]
  if (!unique.length) return map
  const rows = await prisma.vocabulary.findMany({
    where: { word: { in: unique } },
    select: { word: true, id: true, senseKey: true },
    orderBy: { senseKey: 'asc' }
  })
  for (const row of rows) {
    if (!map.has(row.word)) map.set(row.word, row.id)
  }
  return map
}

/** 单题抽取：同层随机候选，id 解析失败顺延下一候选。 */
const DRAW_CANDIDATE_LIMIT = 30

async function drawQuestion(
  pool: VstPool,
  level: VstLevel,
  index: number,
  usedWords: ReadonlySet<string>,
  rnd: () => number,
  theme?: string
): Promise<VstQuestion> {
  const levelWords = pool.words.slice(level.from - 1, level.to)
  const candidates = shuffled(
    levelWords.filter(w => !usedWords.has(w.word) && (!theme || w.theme === theme)),
    rnd
  )
  for (const target of candidates.slice(0, DRAW_CANDIDATE_LIMIT)) {
    const wordId = (await resolveWordIds([target.word])).get(target.word)
    if (!wordId) continue
    const distractors = pickDistractors(levelWords, target, VST_OPTION_COUNT - 1, rnd)
    const question = assembleQuestion({ index, band: level.band, target, wordId }, distractors, rnd)
    return theme ? { ...question, theme } : question
  }
  throw new VstDrawError(`第 ${level.band} 层抽不到可用词`)
}

function assess(pool: VstPool, answers: readonly VstAnswerRecord[], options?: VstModelOptions) {
  return assessVocabulary(pool.words.length, answerInputs(pool.positions, answers), options)
}

/** 抽下一道主题加测题；各主题都问够了返回 null。 */
async function drawThemeQuestion(
  pool: VstPool,
  questions: readonly VstQuestion[],
  answers: readonly VstAnswerRecord[],
  rnd: () => number
): Promise<VstQuestion | null> {
  const asked = questions.flatMap(q =>
    q.theme ? [{ theme: q.theme, position: pool.positions.get(q.word) ?? 0 }] : []
  )
  const usedWords = new Set(questions.map(q => q.word))
  const slot = nextThemeSlot(pool, answerInputs(pool.positions, answers), asked, usedWords)
  return slot ? drawQuestion(pool, slot.level, questions.length, usedWords, rnd, slot.theme) : null
}

/** 做完普通测试接着做深度：把已答的题带到新会话，不重做、不重复记练习记录。 */
async function startFromNormal(
  learnerId: string,
  sourceId: string,
  rnd: () => number
): Promise<VstSessionRecord> {
  const source = await getVstSession(learnerId, sourceId)
  if (source.flow !== 'normal' || source.status !== 'completed') {
    throw new VstAnswerConflictError('只能从做完的普通测试继续')
  }
  if (source.score < VST_DEEP_MIN_SCORE) {
    throw new VstAnswerConflictError(`词汇量不到 ${VST_DEEP_MIN_SCORE} 词，暂时不用做主题加测`)
  }
  const pool = loadVstPool()
  const next = await drawThemeQuestion(pool, source.questions, source.answers, rnd)
  if (!next) throw new VstDrawError('没有可用的主题词')
  const remaining = deepRemainingUpperBound(
    pool,
    answerInputs(pool.positions, source.answers),
    themeAskedOf(pool, source.questions)
  )
  return createSession(learnerId, {
    mode: source.mode,
    flow: 'deep',
    total: source.answeredCount + remaining,
    currentBand: next.band,
    answeredCount: source.answeredCount,
    questions: [...source.questions, next],
    answers: source.answers,
    radar: source.radar
  })
}

async function createSession(
  learnerId: string,
  data: Pick<
    VstSessionRecord,
    'mode' | 'flow' | 'total' | 'currentBand' | 'answeredCount' | 'questions' | 'answers' | 'radar'
  >
): Promise<VstSessionRecord> {
  // 同一学习者每次只保留一个进行中的会话；新开测试时把旧的未完成会话标记为已放弃。
  await prisma.vstSession.updateMany({
    where: { learnerId, status: 'active' },
    data: { status: 'abandoned' }
  })
  const row = await prisma.vstSession.create({
    data: {
      learnerId,
      mode: data.mode,
      flow: data.flow,
      status: 'active',
      total: data.total,
      currentBand: data.currentBand,
      answeredCount: data.answeredCount,
      questions: data.questions as unknown as Prisma.InputJsonValue,
      answers: data.answers as unknown as Prisma.InputJsonValue,
      score: data.radar.score,
      radar: data.radar as unknown as Prisma.InputJsonValue
    }
  })
  return parseSession(row)
}
interface VstSessionRow {
  id: string
  learnerId: string
  mode: string
  flow: string
  status: string
  total: number
  currentBand: number
  answeredCount: number
  questions: unknown
  answers: unknown
  score: number
  radar: unknown
  finishedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

function normalizeRadar(raw: unknown): VstRadar {
  if (raw && typeof raw === 'object' && Array.isArray((raw as { bands?: unknown }).bands)) {
    return raw as VstRadar
  }
  return { score: 0, low: 0, high: 0, bands: [] }
}

function parseStatus(raw: string): VstSessionStatus {
  if (raw === 'completed' || raw === 'abandoned') return raw
  return 'active'
}

function parseSession(row: VstSessionRow): VstSessionRecord {
  return {
    id: row.id,
    learnerId: row.learnerId,
    mode: row.mode as VstMode,
    flow: row.flow as VstFlow,
    status: parseStatus(row.status),
    total: row.total,
    currentBand: row.currentBand,
    answeredCount: row.answeredCount,
    questions: Array.isArray(row.questions) ? (row.questions as VstQuestion[]) : [],
    answers: Array.isArray(row.answers) ? (row.answers as VstAnswerRecord[]) : [],
    score: row.score,
    radar: normalizeRadar(row.radar),
    finishedAt: row.finishedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }
}

/** 开会话并抽第一题；带 fromSessionId 时接着普通测试做深度部分。 */
export async function startVstSession(
  learnerId: string,
  dto: VstStartDto,
  rnd: () => number = Math.random
): Promise<VstSessionRecord> {
  if (dto.fromSessionId) return startFromNormal(learnerId, dto.fromSessionId, rnd)
  const pool = loadVstPool()
  const { radar, nextLevel: level } = assess(pool, [], await warmStartOptions(learnerId, pool))
  return createSession(learnerId, {
    mode: dto.mode,
    flow: dto.flow,
    total: dto.flow === 'deep' ? VST_MAX_QUESTIONS + VST_DEEP_QUESTIONS : VST_MAX_QUESTIONS,
    currentBand: level.band,
    answeredCount: 0,
    questions: [await drawQuestion(pool, level, 0, new Set(), rnd)],
    answers: [],
    radar
  })
}

const WARM_START_DAYS = 90
/** 上次成绩的弱先验：90 天内做完过普通测试的学生，从上次分数所在层开始试探。 */
async function warmStartOptions(
  learnerId: string,
  pool: VstPool
): Promise<VstModelOptions | undefined> {
  const last = await prisma.vstSession.findFirst({
    where: {
      learnerId,
      flow: 'normal',
      status: 'completed',
      createdAt: { gte: new Date(Date.now() - WARM_START_DAYS * 86400_000) }
    },
    orderBy: { createdAt: 'desc' },
    select: { score: true }
  })
  if (!last || last.score < 200) return undefined
  return {
    midPrior: { mean: last.score, sd: 800 },
    startBand: levelAt(pool.words.length, Math.min(Math.round(last.score) - 1, pool.words.length - 1)).band
  }
}
/** 查会话（learner 归属校验）。 */
export async function getVstSession(
  learnerId: string,
  sessionId: string
): Promise<VstSessionRecord> {
  const row = await prisma.vstSession.findFirst({ where: { id: sessionId, learnerId } })
  if (!row) throw new VstSessionNotFoundError()
  return parseSession(row)
}

/** 查当前学习者进行中的会话（服务端兜底续测，不依赖本地缓存）。 */
export async function getActiveVstSession(learnerId: string): Promise<VstSessionRecord | null> {
  const row = await prisma.vstSession.findFirst({
    where: { learnerId, status: 'active' },
    orderBy: { updatedAt: 'desc' }
  })
  return row ? parseSession(row) : null
}

/** 测试历史列表（不返回题目/答案大字段，只给摘要）。 */
export async function listVstSessions(
  learnerId: string,
  options: ListVstSessionsOptions = {}
): Promise<{ total: number; items: VstSessionSummary[] }> {
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 20), 1), 50)
  const where: Prisma.VstSessionWhereInput = {
    learnerId,
    ...(options.status ? { status: options.status } : {})
  }
  const [total, rows] = await Promise.all([
    prisma.vstSession.count({ where }),
    prisma.vstSession.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        mode: true,
        flow: true,
        status: true,
        total: true,
        answeredCount: true,
        score: true,
        answers: true,
        createdAt: true,
        finishedAt: true
      }
    })
  ])
  const items: VstSessionSummary[] = rows.map(row => {
    const answers = Array.isArray(row.answers) ? (row.answers as unknown as VstAnswerRecord[]) : []
    return {
      id: row.id,
      mode: row.mode as VstMode,
      flow: row.flow as VstFlow,
      status: parseStatus(row.status),
      total: row.total,
      answeredCount: row.answeredCount,
      correctCount: answers.filter(a => a.isCorrect === true).length,
      score: row.score,
      createdAt: row.createdAt,
      finishedAt: row.finishedAt
    }
  })
  return { total, items }
}

/** 放弃进行中的会话（重新选择模式/出题方式时调用）。 */
export async function abandonVstSession(
  learnerId: string,
  sessionId: string
): Promise<VstSessionRecord> {
  const session = await getVstSession(learnerId, sessionId)
  if (session.status === 'completed') throw new VstAnswerConflictError('会话已结束')
  if (session.status === 'active') {
    await prisma.vstSession.updateMany({
      where: { id: sessionId, learnerId, status: 'active' },
      data: { status: 'abandoned' }
    })
  }
  return getVstSession(learnerId, sessionId)
}

/** 提交一题作答：判分落库 + CAT 升降带/连错停 + 估分雷达。 */
export async function recordVstAnswer(
  learnerId: string,
  sessionId: string,
  dto: VstAnswerDto,
  rnd: () => number = Math.random
): Promise<VstAnswerResult> {
  const session = await getVstSession(learnerId, sessionId)
  if (session.status !== 'active') throw new VstAnswerConflictError('会话已结束')
  if (dto.index !== session.answeredCount) throw new VstAnswerConflictError()
  const question = session.questions[session.answeredCount]
  if (!question) throw new VstDrawError('会话缺少当前题目')
  if (dto.optionIndex < VST_DONT_KNOW || dto.optionIndex >= question.options.length) {
    throw new VstAnswerConflictError('选项不存在')
  }

  const isCorrect = dto.optionIndex === question.correctOption
  const pool = loadVstPool()
  const answers: VstAnswerRecord[] = [
    ...session.answers,
    {
      index: question.index,
      word: question.word,
      wordId: question.wordId,
      band: question.band,
      optionIndex: dto.optionIndex,
      correctOption: question.correctOption,
      isCorrect
    }
  ]
  const answeredCount = session.answeredCount + 1
  const { radar, sd, nextLevel } = assess(pool, answers)

  // 未结束则就地抽下一题（事务冲突时丢弃，无副作用）
  const questions: VstQuestion[] = [...session.questions]
  let total = session.total
  let nextQuestion: VstQuestion | null = null
  let finished = false
  const inputs = answerInputs(pool.positions, answers)
  if (question.theme) {
    nextQuestion = await drawThemeQuestion(pool, questions, answers, rnd)
    finished = !nextQuestion
  } else if (!isEstimateDone(answeredCount, sd)) {
    const usedWords = new Set(questions.map(q => q.word))
    nextQuestion = await drawQuestion(pool, nextLevel, questions.length, usedWords, rnd)
  } else if (session.flow === 'deep' && radar.score >= VST_DEEP_MIN_SCORE) {
    nextQuestion = await drawThemeQuestion(pool, questions, answers, rnd)
    finished = !nextQuestion
  } else {
    finished = true
  }
  if (nextQuestion) questions.push(nextQuestion)
  if (session.flow === 'deep') {
    // 主题加测提前收尾时总题数随之下降，进度条保持真实
    total = finished ? answeredCount : answeredCount + deepRemainingUpperBound(pool, inputs, themeAskedOf(pool, questions))
  }
  const currentBand =
    nextQuestion?.band ?? levelAt(pool.words.length, pool.positions.get(question.word) ?? 0).band
  if (finished && session.flow === 'deep') {
    radar.deep = buildDeepReport(pool, answerInputs(pool.positions, answers), questions.some(q => q.theme))
  }
  const status = finished ? 'completed' : 'active'
  const finishedAt = finished ? new Date() : null
  await prisma.$transaction(async tx => {
    // 乐观锁：answeredCount 未变才认领这题（并发/重试防双记）
    const claimed = await tx.vstSession.updateMany({
      where: {
        id: sessionId,
        learnerId,
        status: 'active',
        answeredCount: session.answeredCount
      },
      data: {
        status,
        total,
        answeredCount,
        questions: questions as unknown as Prisma.InputJsonValue,
        answers: answers as unknown as Prisma.InputJsonValue,
        currentBand,
        score: radar.score,
        radar: radar as unknown as Prisma.InputJsonValue,
        ...(finishedAt ? { finishedAt } : {})
      }
    })
    if (!claimed.count) throw new VstAnswerConflictError('答题进度已变化，请刷新重试')
    await tx.trainingRecord.create({
      data: { learnerId, wordId: question.wordId, type: 'vst', isCorrect }
    })
    await tx.vocabularyStat.upsert({
      where: { learnerId_wordId_type: { learnerId, wordId: question.wordId, type: 'vst' } },
      create: {
        learnerId,
        wordId: question.wordId,
        type: 'vst',
        practiceCount: 1,
        correctCount: isCorrect ? 1 : 0,
        lastPractice: new Date()
      },
      update: {
        practiceCount: { increment: 1 },
        ...(isCorrect ? { correctCount: { increment: 1 } } : {}),
        lastPractice: new Date()
      }
    })
  })

  return {
    index: question.index,
    word: question.word,
    band: question.band,
    isCorrect,
    optionIndex: dto.optionIndex,
    correctOption: question.correctOption,
    correctMeaning: question.meaningZh,
    answeredCount,
    total,
    currentBand,
    finished,
    nextQuestion,
    score: finished ? radar.score : null,
    radar: finished ? radar : null
  }
}