import { Prisma } from '@prisma/client'
import {
  VST_BANDS,
  loadVstPool,
  type VstBand,
  type VstPool,
  type VstPoolWord
} from '../data/vocabulary/vst-pool'
import prisma from '../prisma/client'
import {
  VST_CAT_MAX_QUESTIONS,
  VST_CAT_START_BAND,
  VST_CAT_WRONG_STOP,
  VST_CLASSIC_PER_BAND,
  VST_CLASSIC_QUESTIONS,
  VST_OPTION_COUNT,
  assembleQuestion,
  estimateRadar,
  nextCatBand,
  pickDistractors,
  shuffled,
  type VstAnswerRecord,
  type VstFlow,
  type VstMode,
  type VstQuestion,
  type VstRadar
} from './vst-logic'

/**
 * VST 服务（方案 §4.3 / §五 step 3）：
 * - startVstSession：classic 一次抽满 40 题（每带 8）；cat 只抽 band3 首题；
 * - recordVstAnswer：判分 → TrainingRecord(type='vst') ＋ VocabularyStat(type='vst')
 *   轻量落库（无 FSRS 字段，复习队列按 TRAINING_TYPES 过滤不受影响）；
 *   cat 对→升带 / 错→降带，连错 2 或答满即 completed 并出估分雷达；
 * - getVstSession：会话全量（题序 + 作答 + 估分）。
 *
 * wordId 解析：抽中的词按 word 原文查 zy_cf_vocabulary（senseKey '' 优先）；
 * 查不到（理论上池 100% 在库）→ 换同带下一候选重抽。
 */

export interface VstStartDto {
  mode: VstMode
  flow: VstFlow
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
  wrongStreak: number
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
  band: VstBand
  isCorrect: boolean
  optionIndex: number
  correctOption: number
  correctMeaning: string
  answeredCount: number
  total: number
  currentBand: number
  wrongStreak: number
  finished: boolean
  /** CAT 未结束时抽出的下一题；classic 恒 null（题已预抽） */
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

function buildQuestionFrom(
  pool: VstPool,
  band: VstBand,
  target: VstPoolWord,
  wordId: string,
  index: number,
  rnd: () => number
): VstQuestion {
  const distractors = pickDistractors(pool, band, target, VST_OPTION_COUNT - 1, rnd)
  return assembleQuestion({ index, band, target, wordId }, distractors, rnd)
}

/** CAT 单题抽取：同带随机候选，id 解析失败顺延下一候选。 */
const DRAW_CANDIDATE_LIMIT = 30

async function drawQuestion(
  pool: VstPool,
  band: VstBand,
  index: number,
  usedWords: ReadonlySet<string>,
  rnd: () => number
): Promise<VstQuestion> {
  const candidates = shuffled(
    pool.words[band].filter(w => !usedWords.has(w.word)),
    rnd
  )
  if (!candidates.length) throw new VstDrawError(`band ${band} 无可用词`)
  for (const target of candidates.slice(0, DRAW_CANDIDATE_LIMIT)) {
    const ids = await resolveWordIds([target.word])
    const wordId = ids.get(target.word)
    if (!wordId) continue
    return buildQuestionFrom(pool, band, target, wordId, index, rnd)
  }
  throw new VstDrawError(`band ${band} 词 id 解析全部失败`)
}

/** classic 每带抽 count 题（批内解析 id，失败顺延）。 */
const DRAW_BATCH_SIZE = 20

async function drawQuestionsForBand(
  pool: VstPool,
  band: VstBand,
  count: number,
  startIndex: number,
  usedWords: Set<string>,
  rnd: () => number
): Promise<VstQuestion[]> {
  const out: VstQuestion[] = []
  const candidates = shuffled(pool.words[band], rnd)
  for (let i = 0; i < candidates.length && out.length < count; i += DRAW_BATCH_SIZE) {
    const batch = candidates
      .slice(i, i + DRAW_BATCH_SIZE)
      .filter(w => !usedWords.has(w.word))
    if (!batch.length) continue
    const ids = await resolveWordIds(batch.map(w => w.word))
    for (const target of batch) {
      if (out.length >= count) break
      const wordId = ids.get(target.word)
      if (!wordId) continue
      usedWords.add(target.word)
      out.push(buildQuestionFrom(pool, band, target, wordId, startIndex + out.length, rnd))
    }
  }
  if (out.length < count) {
    throw new VstDrawError(`band ${band} 仅抽出 ${out.length}/${count} 题`)
  }
  return out
}

interface VstSessionRow {
  id: string
  learnerId: string
  mode: string
  flow: string
  status: string
  total: number
  currentBand: number
  wrongStreak: number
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
  return { score: 0, bands: [] }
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
    wrongStreak: row.wrongStreak,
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

/** 开会话：classic 预抽 40 题；cat 抽 band3 首题。 */
export async function startVstSession(
  learnerId: string,
  dto: VstStartDto,
  rnd: () => number = Math.random
): Promise<VstSessionRecord> {
  const pool = loadVstPool()
  const usedWords = new Set<string>()
  const questions: VstQuestion[] = []
  if (dto.flow === 'classic') {
    for (const band of VST_BANDS) {
      const picked = await drawQuestionsForBand(
        pool,
        band,
        VST_CLASSIC_PER_BAND,
        questions.length,
        usedWords,
        rnd
      )
      questions.push(...picked)
    }
  } else {
    questions.push(await drawQuestion(pool, VST_CAT_START_BAND, 0, usedWords, rnd))
  }
  // 同一学习者每次只保留一个进行中的会话；新开测试时把旧的未完成会话标记为已放弃。
  await prisma.vstSession.updateMany({
    where: { learnerId, status: 'active' },
    data: { status: 'abandoned' }
  })
  const row = await prisma.vstSession.create({
    data: {
      learnerId,
      mode: dto.mode,
      flow: dto.flow,
      status: 'active',
      total: dto.flow === 'classic' ? VST_CLASSIC_QUESTIONS : VST_CAT_MAX_QUESTIONS,
      currentBand: dto.flow === 'cat' ? VST_CAT_START_BAND : 0,
      wrongStreak: 0,
      answeredCount: 0,
      questions: questions as unknown as Prisma.InputJsonValue,
      answers: [] as unknown as Prisma.InputJsonValue,
      score: 0,
      radar: estimateRadar(pool, []) as unknown as Prisma.InputJsonValue
    }
  })
  return parseSession(row)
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
  if (dto.optionIndex < 0 || dto.optionIndex >= question.options.length) {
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
  const wrongStreak = isCorrect ? 0 : session.wrongStreak + 1
  const maxQuestions =
    session.flow === 'cat' ? VST_CAT_MAX_QUESTIONS : VST_CLASSIC_QUESTIONS
  // 连错停只属于 CAT；classic 固定答满 40 题，不能因为前两题连错提前结束。
  const finished =
    (session.flow === 'cat' && wrongStreak >= VST_CAT_WRONG_STOP) ||
    answeredCount >= maxQuestions
  const nextBand: VstBand | null =
    session.flow === 'cat' ? nextCatBand(question.band, isCorrect) : null
  const currentBand = nextBand ?? session.currentBand
  const radar = estimateRadar(
    pool,
    answers.map(a => ({ band: a.band, isCorrect: a.isCorrect }))
  )
  const status = finished ? 'completed' : 'active'

  // CAT：未结束则就地抽下一题（事务冲突时丢弃，无副作用）
  const questions: VstQuestion[] = [...session.questions]
  let nextQuestion: VstQuestion | null = null
  if (nextBand !== null && !finished) {
    const usedWords = new Set(questions.map(q => q.word))
    nextQuestion = await drawQuestion(pool, nextBand, questions.length, usedWords, rnd)
    questions.push(nextQuestion)
  }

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
        answeredCount,
        questions: questions as unknown as Prisma.InputJsonValue,
        answers: answers as unknown as Prisma.InputJsonValue,
        currentBand,
        wrongStreak,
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
    total: session.total,
    currentBand,
    wrongStreak,
    finished,
    nextQuestion,
    score: finished ? radar.score : null,
    radar: finished ? radar : null
  }
}