import 'dotenv/config'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import { PrismaClient } from '@prisma/client'
import { generateTotp } from '../utils/totp'
import { hashPassword } from '../utils/password'
import { addDaysToKey, todayKey } from '../utils/date-key'
import { weekStartOf } from '../services/weekly-report-logic'
import { loadVstPool } from '../data/vocabulary/vst-pool'
import { bookContentId, vocabularyContentId } from '../utils/content-id'

const TEST_BASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || ''
const DB_TESTS_ENABLED =
  Boolean(process.env.TEST_DATABASE_URL) || process.env.RUN_DB_TESTS === '1'

function findServerRoot(): string {
  let dir = process.cwd()
  for (let depth = 0; depth < 4; depth += 1) {
    if (fs.existsSync(path.join(dir, 'prisma', 'schema.prisma'))) return dir
    const nested = path.join(dir, 'server')
    if (fs.existsSync(path.join(nested, 'prisma', 'schema.prisma'))) return nested
    dir = path.dirname(dir)
  }
  throw new Error('找不到 server 目录（prisma/schema.prisma）')
}

function schemaName(): string {
  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const name = `it_${suffix}`
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error('非法测试 schema 名称')
  return name
}

function testUrl(baseUrl: string, schema: string): string {
  const url = new URL(baseUrl)
  url.searchParams.set('schema', schema)
  return url.toString()
}

describe.skipIf(!DB_TESTS_ENABLED || !TEST_BASE_URL)('critical API flows', () => {
  let api: ReturnType<typeof request>
  let prisma: PrismaClient
  let admin: PrismaClient
  let schema = ''
  let bookId = ''
  let bookCode = ''
  let pointId = ''
  let pointAnswer = ''
  let accessToken = ''
  let refreshToken = ''
  let accountUserId = ''
  let accountUsername = ''
  let learnerId = ''
  let sessionToken = ''
  let sessionWordIds: string[] = []

  beforeAll(async () => {
    if (!TEST_BASE_URL) throw new Error('缺少 TEST_DATABASE_URL 或 DATABASE_URL')

    schema = schemaName()
    const url = testUrl(TEST_BASE_URL, schema)

    admin = new PrismaClient({ datasources: { db: { url: TEST_BASE_URL } } })
    await admin.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS "${schema}"`)

    const serverRoot = findServerRoot()
    execFileSync(
      process.execPath,
      [path.join(serverRoot, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'],
      {
        cwd: serverRoot,
        env: { ...process.env, DATABASE_URL: url },
        stdio: 'pipe'
      }
    )

    process.env.NODE_ENV = 'test'
    process.env.DATABASE_URL = url
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration_test_access_secret_at_least_32_chars'
    process.env.JWT_REFRESH_SECRET =
      process.env.JWT_REFRESH_SECRET || 'integration_test_refresh_secret_at_least_32_chars'
    // 强制聊天走确定性 fallback，避免测试环境误连真实 LLM。
    // 置空而不是删除：app.ts 的 dotenv 会把 .env 里已删除的 key 重新加载回来。
    process.env.OPENAI_API_KEY = ''
    process.env.DEEPSEEK_API_KEY = ''

    const { createApp } = await import('../app')
    prisma = (await import('../prisma/client')).default
    api = request(createApp())

    const { seedEntitlementCatalog } = await import('../entitlements/seed')
    await seedEntitlementCatalog()

    const stamp = Date.now()
    bookCode = `it-book-${stamp}`
    const book = await prisma.book.create({
      data: {
        id: bookContentId(bookCode),
        name: `集成测试词书 ${stamp}`,
        code: bookCode,
        level: 'test',
        wordCount: 3,
        isFree: true
      }
    })
    bookId = book.id

    const words = await Promise.all(
      ['apple', 'banana', 'cherry'].map((word, index) =>
        prisma.vocabulary.create({
          data: {
            id: vocabularyContentId(`${word}-${stamp}`),
            word: `${word}-${stamp}`,
            meaning: `${word} 的测试释义 ${index + 1}`
          }
        })
      )
    )
    await prisma.bookVocabulary.createMany({
      data: words.map((word, index) => ({
        bookId: book.id,
        wordId: word.id,
        sortOrder: index,
        meaning: word.meaning
      }))
    })

    pointAnswer = '疑是地上霜'
    const point = await prisma.chinesePublished.create({
      data: {
        kind: 'poem',
        level: 'L1',
        grade: '三年级上',
        prompt: '床前明月光',
        answer: pointAnswer,
        questionType: 'dictation',
        status: 'published',
        isActive: true,
        difficulty: 'primary',
        entryKey: `it-entry-${stamp}`,
        lemma: '静夜思'
      }
    })
    pointId = point.id
  }, 120_000)

  afterAll(async () => {
    if (prisma) await prisma.$disconnect()
    if (admin && schema) {
      await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
      await admin.$disconnect()
    }
  }, 60_000)

  async function registerAccount(username: string, password = 'TestPass123!') {
    const phone = `138${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
    const sent = await api.post('/api/auth/sms/send').send({ phone })
    expect(sent.status).toBe(200)
    return api.post('/api/auth/register').send({
      username,
      password,
      phone,
      code: sent.body.data.debugCode
    })
  }

  function authed(req: request.Test) {
    return req.set('Authorization', `Bearer ${accessToken}`)
  }

  it('registers, logs in and refreshes tokens', async () => {
    const username = `it_user_${Date.now()}`
    const registered = await registerAccount(username)
    expect(registered.status).toBe(201)
    expect(registered.body.accessToken).toBeTruthy()
    expect(registered.body.refreshToken).toBeTruthy()

    accessToken = registered.body.accessToken
    refreshToken = registered.body.refreshToken
    accountUserId = registered.body.user.id
    accountUsername = username

    const login = await api
      .post('/api/auth/login')
      .send({ username, password: 'TestPass123!' })
    expect(login.status).toBe(200)
    expect(login.body.accessToken).toBeTruthy()

    const refreshed = await api.post('/api/auth/refresh').send({ refreshToken })
    expect(refreshed.status).toBe(200)
    expect(refreshed.body.accessToken).toBeTruthy()
  })

  it('requires phone verification on registration', async () => {
    const username = `it_nophone_${Date.now()}`
    const registered = await api.post('/api/auth/register').send({
      username,
      password: 'TestPass123!'
    })
    expect(registered.status).toBe(400)
    expect(registered.body.code).toBe('INVALID_REQUEST')
  })

  it('returns the free baseline entitlements', async () => {
    const result = await authed(api.get('/api/entitlements'))
    expect(result.status).toBe(200)

    const permissions = result.body.data.permissions as Record<string, unknown>
    expect(permissions['english.recognition']).toMatchObject({ active: true })
    expect(permissions['english.books.all']).toBeUndefined()
    expect(permissions['ai.chat.text']).toMatchObject({
      active: true,
      limitValue: 5,
      period: 'day'
    })
    expect(result.body.data.credits.balance).toBe(0)
  })

  it('creates the learner and loads a signed training session', async () => {
    const student = await authed(api.post('/api/auth/students')).send({ name: '集成测试学生' })
    expect(student.status).toBe(201)
    learnerId = student.body.learner.id
    expect(learnerId).toBeTruthy()

    const active = await authed(api.put('/api/auth/students/active')).send({
      studentId: learnerId
    })
    expect(active.status).toBe(200)

    const session = await authed(
      api.get(`/api/books/${bookCode}/session`).query({ count: 2, mode: 'coverage' })
    )
    expect(session.status).toBe(200)
    expect(session.body.data.words.length).toBeGreaterThan(0)
    expect(session.body.data.sessionToken).toBeTruthy()

    sessionWordIds = session.body.data.words.map((word: { id: string }) => word.id)
    sessionToken = session.body.data.sessionToken
  })

  it('rejects an invalid word type with a 400 envelope', async () => {
    const invalid = await authed(api.post('/api/training/practice')).send({
      wordId: sessionWordIds[0],
      type: 'invalid-type',
      isCorrect: true
    })
    expect(invalid.status).toBe(400)
    expect(invalid.body.code).toBe('INVALID_REQUEST')
    expect(invalid.body.details?.length).toBeGreaterThan(0)
  })

  it('practices a word and completes the session', async () => {
    const practiced = await authed(api.post('/api/training/practice')).send({
      wordId: sessionWordIds[0],
      type: 'reading',
      isCorrect: true
    })
    expect(practiced.status).toBe(200)

    const stat = await prisma.vocabularyStat.findUnique({
      where: {
        learnerId_wordId_type: {
          learnerId,
          wordId: sessionWordIds[0],
          type: 'reading'
        }
      }
    })
    expect(stat).not.toBeNull()

    const completed = await authed(api.post('/api/training/session/complete')).send({
      bookCode,
      wordIds: sessionWordIds,
      sessionTokens: [sessionToken]
    })
    expect(completed.status).toBe(200)

    const progress = await prisma.bookStudyProgress.findUnique({
      where: { learnerId_bookId: { learnerId, bookId } }
    })
    expect(progress?.practicedWordIds).toEqual(expect.arrayContaining(sessionWordIds))

    // 第一次答对建立 60 基础分，并同步到词级综合分缓存。
    const scoreStat = await prisma.vocabularyStat.findUnique({
      where: {
        learnerId_wordId_type: {
          learnerId,
          wordId: sessionWordIds[0],
          type: 'reading'
        }
      }
    })
    expect(scoreStat?.score).toBe(60)
    expect(scoreStat?.scoreSuccesses).toBe(1)

    const wordScore = await prisma.wordScore.findUnique({
      where: { learnerId_wordId: { learnerId, wordId: sessionWordIds[0] } }
    })
    // 认对一次：认读线峰值 60，词级峰值 = 0.9×60 = 54；今日分同样按 0.9 合成为 54。
    expect(wordScore?.score).toBe(54)
    expect(wordScore?.practiced).toBe(true)
    expect(wordScore?.todayScore).toBe(54)

    const scores = await authed(api.get('/api/vocab/scores'))
    expect(scores.status).toBe(200)
    expect(scores.body.data.summary.totalScore).toBe(54)
    expect(scores.body.data.summary.practicedWords).toBe(1)
    expect(scores.body.data.summary.todayWords).toBe(1)
    expect(scores.body.data.words[0]).toMatchObject({
      wordId: sessionWordIds[0],
      score: 54,
      label: '生疏'
    })
    // 学会第二天再复习，词汇地图和成绩单用同一个天数。
    expect(scores.body.data.words[0].dueInDays).toBe(1)
    // 刚复习完电量 = 峰值 60 × 0.9（只认读的词最高 90，认读占 9 成）。
    expect(scores.body.data.words[0].battery).toBe(54)
    const map = await authed(api.get(`/api/vocab/maps/book/${bookCode}/page`))
    expect(map.body.data.words.find((item: { wordId: string }) => item.wordId === sessionWordIds[0]).dueInDays).toBe(1)
    const mine = await authed(api.get('/api/vocab/maps/mine'))
    expect(mine.body.data.words[0].dueInDays).toBe(1)
  })

  it('runs the fast screening queue and answer flow', async () => {
    const queue = await authed(api.get('/api/screening/queue')).query({
      bookCode,
      skill: 'reading',
      count: 5
    })
    expect(queue.status).toBe(200)
    const words = queue.body.data.words as Array<{ id: string }>
    expect(words.length).toBeGreaterThan(1)
    // Already practiced in reading, so screening must skip it.
    expect(words.every(word => word.id !== sessionWordIds[0])).toBe(true)

    const answered = await authed(api.post('/api/screening/answer')).send({
      bookCode,
      wordId: words[0].id,
      skill: 'reading',
      firstTryCorrect: false,
      eventuallyCorrect: true
    })
    expect(answered.status).toBe(200)
    expect(answered.body.data.grade).toBe('hard')
    expect(answered.body.data.skipMastered).toBe(false)

    const mark = await prisma.learnerWordMark.findUnique({
      where: { learnerId_wordId: { learnerId, wordId: words[0].id } }
    })
    expect(mark?.skipMastered).toBe(false)
    expect(mark?.inWrongBook).toBe(false)

    // 先错后对：分数按 Hard 记 60，调度走大约一天后的 Good。
    // 当天可以再出现，但不强制；一次选对的词到期前不进智能推荐。
    const screenDaily = await prisma.dailyWordReview.findUnique({
      where: {
        learnerId_wordId_skill_date: {
          learnerId,
          wordId: words[0].id,
          skill: 'reading',
          date: todayKey()
        }
      }
    })
    expect(screenDaily?.settledAt).not.toBeNull()
    expect(screenDaily?.firstTryCorrect).toBe(false)
    expect(screenDaily?.lastCorrect).toBe(true)
    // 筛选按 Hard 立即落分，且不会再被每日结算重复计分。
    expect(screenDaily?.scoreSettledAt).not.toBeNull()

    const screenScoreStat = await prisma.vocabularyStat.findUnique({
      where: {
        learnerId_wordId_type: {
          learnerId,
          wordId: words[0].id,
          type: 'reading'
        }
      }
    })
    expect(screenScoreStat?.score).toBe(60)
    expect(screenScoreStat?.scoreSuccesses).toBe(1)
    expect(screenScoreStat?.due).not.toBeNull()
    // 正常在 1 小时以后；临近午夜时按天到期会规范到次日 0 点，此时按日期判断。
    const screenDue = screenScoreStat!.due!
    expect(
      screenDue.getTime() - Date.now() > 60 * 60 * 1000 || todayKey(screenDue) > todayKey()
    ).toBe(true)

    const clean = await authed(api.post('/api/screening/answer')).send({
      bookCode,
      wordId: words[1].id,
      skill: 'reading',
      firstTryCorrect: true,
      eventuallyCorrect: true
    })
    expect(clean.status).toBe(200)
    expect(clean.body.data.grade).toBe('good')
    expect(clean.body.data.skipMastered).toBe(false)

    const smartAfterScreen = await authed(
      api.get(`/api/books/${bookCode}/session`).query({
        count: 5,
        mode: 'smart',
        type: 'reading'
      })
    )
    expect(smartAfterScreen.status).toBe(200)
    const smartIds = (smartAfterScreen.body.data.words as Array<{ id: string }>).map(word => word.id)
    expect(smartIds).toContain(words[0].id)
    expect(smartIds).not.toContain(words[1].id)

    const typingQueue = await authed(api.get('/api/screening/queue')).query({
      bookCode,
      skill: 'typing',
      count: 5
    })
    expect(typingQueue.status).toBe(200)
    expect((typingQueue.body.data.words as Array<{ id: string }>).length).toBeGreaterThan(0)
  })

  it('aggregates daily review FSRS once and remediates wrong words', async () => {
    const stamp = Date.now()
    const reviewBookCode = `it-daily-${stamp}`
    const reviewBook = await prisma.book.create({
      data: {
        id: bookContentId(reviewBookCode),
        name: `每日聚合测试书 ${stamp}`,
        code: reviewBookCode,
        level: 'test',
        wordCount: 4,
        isFree: true
      }
    })
    const reviewWords = await Promise.all(
      ['alpha', 'bravo', 'charlie', 'delta'].map((word, index) =>
        prisma.vocabulary.create({
          data: {
            id: vocabularyContentId(`${word}-${stamp}`),
            word: `${word}-${stamp}`,
            meaning: `${word} 的每日聚合释义 ${index + 1}`
          }
        })
      )
    )
    await prisma.bookVocabulary.createMany({
      data: reviewWords.map((word, index) => ({
        bookId: reviewBook.id,
        wordId: word.id,
        sortOrder: index,
        meaning: word.meaning
      }))
    })

    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000)
    await prisma.vocabularyStat.create({
      data: {
        learnerId,
        wordId: reviewWords[0].id,
        type: 'reading',
        practiceCount: 3,
        correctCount: 3,
        due: yesterday,
        stability: 1,
        difficulty: 5,
        reps: 2,
        lapses: 0,
        fsrsState: 'Review',
        lastReview: yesterday,
        lastPractice: yesterday,
        retrievability: 0.8,
        recentLapse: false,
        learningSteps: 0,
        scheduledDays: 1
      }
    })

    const session = await authed(
      api.get(`/api/books/${reviewBookCode}/session`).query({
        count: 4,
        mode: 'coverage',
        type: 'reading'
      })
    )
    expect(session.status).toBe(200)
    expect(session.body.data.sessionToken).toBeTruthy()

    // 第一次作答：Review 词先记每日聚合，不立即推进 FSRS。
    const first = await authed(api.post('/api/training/practice')).send({
      wordId: reviewWords[0].id,
      type: 'reading',
      isCorrect: true
    })
    expect(first.status).toBe(200)
    expect(first.body.data.practiceCount).toBe(4)

    const statBefore = await prisma.vocabularyStat.findUnique({
      where: {
        learnerId_wordId_type: {
          learnerId,
          wordId: reviewWords[0].id,
          type: 'reading'
        }
      }
    })
    expect(statBefore?.practiceCount).toBe(3)
    expect(statBefore?.reps).toBe(2)

    const dailyRow = await prisma.dailyWordReview.findUnique({
      where: {
        learnerId_wordId_skill_date: {
          learnerId,
          wordId: reviewWords[0].id,
          skill: 'reading',
          date: todayKey()
        }
      }
    })
    expect(dailyRow?.wasReview).toBe(true)
    expect(dailyRow?.firstTryCorrect).toBe(true)
    expect(dailyRow?.lastCorrect).toBe(true)
    expect(dailyRow?.settledAt).toBeNull()

    // 会话结束：一天只落一次 FSRS。
    const completed = await authed(api.post('/api/training/session/complete')).send({
      bookCode: reviewBookCode,
      wordIds: [reviewWords[0].id],
      sessionTokens: [session.body.data.sessionToken]
    })
    expect(completed.status).toBe(200)

    const statAfter = await prisma.vocabularyStat.findUnique({
      where: {
        learnerId_wordId_type: {
          learnerId,
          wordId: reviewWords[0].id,
          type: 'reading'
        }
      }
    })
    expect(statAfter?.practiceCount).toBe(4)
    expect(statAfter?.reps).toBe(3)

    const settledRow = await prisma.dailyWordReview.findUnique({
      where: {
        learnerId_wordId_skill_date: {
          learnerId: dailyRow!.learnerId,
          wordId: dailyRow!.wordId,
          skill: dailyRow!.skill,
          date: dailyRow!.date
        }
      }
    })
    expect(settledRow?.settledAt).not.toBeNull()

    // 同一天再作答：只累计展示计数，FSRS 不再变化。
    const second = await authed(api.post('/api/training/practice')).send({
      wordId: reviewWords[0].id,
      type: 'reading',
      isCorrect: true
    })
    expect(second.status).toBe(200)
    const statLater = await prisma.vocabularyStat.findUnique({
      where: {
        learnerId_wordId_type: {
          learnerId,
          wordId: reviewWords[0].id,
          type: 'reading'
        }
      }
    })
    expect(statLater?.practiceCount).toBe(5)
    expect(statLater?.reps).toBe(statAfter?.reps)

    // 当天已写对的词不再出现；当天没写对的词优先补救。
    await prisma.dailyWordReview.create({
      data: {
        learnerId,
        wordId: reviewWords[1].id,
        skill: 'reading',
        date: todayKey(),
        attempts: 1,
        correctCount: 1,
        firstTryCorrect: true,
        lastCorrect: true,
        wasReview: false
      }
    })
    await prisma.dailyWordReview.create({
      data: {
        learnerId,
        wordId: reviewWords[2].id,
        skill: 'reading',
        date: todayKey(),
        attempts: 1,
        correctCount: 0,
        firstTryCorrect: false,
        lastCorrect: false,
        wasReview: false
      }
    })

    const queue = await authed(
      api.get(`/api/books/${reviewBookCode}/session`).query({
        count: 1,
        mode: 'smart',
        type: 'reading'
      })
    )
    expect(queue.status).toBe(200)
    const queuedIds = (queue.body.data.words as Array<{ id: string }>).map(word => word.id)
    expect(queuedIds).not.toContain(reviewWords[1].id)
    expect(queuedIds[0]).toBe(reviewWords[2].id)

    // 拼读 Review 词：作答只写每日聚合，flush 时按当天表现落一次 FSRS。
    await prisma.typingModeStat.create({
      data: {
        learnerId,
        wordId: reviewWords[3].id,
        mode: 'follow',
        practiceCount: 2,
        correctCount: 2,
        due: yesterday,
        stability: 1,
        difficulty: 5,
        reps: 1,
        lapses: 0,
        fsrsState: 'Review',
        lastReview: yesterday,
        lastPractice: yesterday,
        retrievability: 0.8,
        recentLapse: false,
        learningSteps: 0,
        scheduledDays: 1
      }
    })

    const typingFirst = await authed(api.post('/api/typing/answer')).send({
      wordId: reviewWords[3].id,
      isCorrect: true,
      mode: 'follow'
    })
    expect(typingFirst.status).toBe(200)

    const typingBefore = await prisma.typingModeStat.findUnique({
      where: {
        learnerId_wordId_mode: {
          learnerId,
          wordId: reviewWords[3].id,
          mode: 'follow'
        }
      }
    })
    expect(typingBefore?.practiceCount).toBe(2)
    expect(typingBefore?.reps).toBe(1)

    const flushed = await authed(api.post('/api/typing/reviews/flush')).send({})
    expect(flushed.status).toBe(200)
    expect(flushed.body.data.settled).toBeGreaterThanOrEqual(1)

    const typingAfter = await prisma.typingModeStat.findUnique({
      where: {
        learnerId_wordId_mode: {
          learnerId,
          wordId: reviewWords[3].id,
          mode: 'follow'
        }
      }
    })
    expect(typingAfter?.practiceCount).toBe(3)
    expect(typingAfter?.reps).toBe(2)

    const typingSecond = await authed(api.post('/api/typing/answer')).send({
      wordId: reviewWords[3].id,
      isCorrect: true,
      mode: 'follow'
    })
    expect(typingSecond.status).toBe(200)
    const typingLater = await prisma.typingModeStat.findUnique({
      where: {
        learnerId_wordId_mode: {
          learnerId,
          wordId: reviewWords[3].id,
          mode: 'follow'
        }
      }
    })
    expect(typingLater?.practiceCount).toBe(3)
    expect(typingLater?.reps).toBe(2)
  })

  it('creates a Chinese course through the API and runs today/review', async () => {
    const created = await authed(api.post('/api/chinese/courses')).send({
      name: '集成测试语文课',
      kinds: ['poem'],
      levels: ['L1'],
      difficulties: ['primary'],
      dailyMinutes: 15
    })
    expect(created.status).toBe(200)
    const courseId = String(created.body.id || '')
    expect(courseId).toBeTruthy()

    const today = await authed(
      api.get(`/api/chinese/courses/${courseId}/today`).query({ mode: 'learn' })
    )
    expect(today.status).toBe(200)
    const items = today.body.items as Array<{ id: string }>
    expect(items.length).toBeGreaterThan(0)
    expect(items.some(item => item.id === pointId)).toBe(true)

    const reviewed = await authed(
      api.post(`/api/chinese/courses/${courseId}/review`)
    ).send({ pointId, answer: pointAnswer, mode: 'learn' })
    expect(reviewed.status).toBe(200)

    const state = await prisma.chineseReviewState.findUnique({
      where: {
        learnerId_courseId_pointId: { learnerId, courseId, pointId }
      }
    })
    expect(state).not.toBeNull()
  })

  it('schedules typing reviews from every mode, most overdue first', async () => {
    const stamp = Date.now()
    const code = `it-due-${stamp}`
    const book = await prisma.book.create({
      data: { id: bookContentId(code), name: `到期测试书 ${stamp}`, code, level: 'test', wordCount: 4, isFree: true }
    })
    const [mastered, screened, slightlyDue, longDue] = await Promise.all(
      ['mastered', 'screened', 'slightly', 'long'].map(word =>
        prisma.vocabulary.create({
          data: { id: vocabularyContentId(`${word}-${stamp}`), word: `${word}-${stamp}`, meaning: word }
        })
      )
    )
    await prisma.bookVocabulary.createMany({
      data: [mastered, screened, slightlyDue, longDue].map((word, index) => ({
        bookId: book.id,
        wordId: word.id,
        sortOrder: index,
        meaning: word.meaning
      }))
    })

    const days = (offset: number) => new Date(Date.now() + offset * 24 * 60 * 60 * 1000)
    const stat = (wordId: string, mode: string, reviewed: number, due: number) => ({
      learnerId,
      wordId,
      mode,
      practiceCount: 1,
      lastReview: days(reviewed),
      due: days(due)
    })
    await prisma.typingModeStat.createMany({
      data: [
        stat(mastered.id, 'follow', -20, -10),
        stat(mastered.id, 'dictation', -5, 30),
        stat(screened.id, 'recall', -1, 7),
        stat(slightlyDue.id, 'follow', -5, -1),
        stat(longDue.id, 'follow', -20, -10)
      ]
    })
    await prisma.learnerWordMark.create({ data: { learnerId, wordId: screened.id, favorite: true } })

    const summary = await authed(api.get('/api/typing/summary')).query({ bookCode: code, mode: 'follow' })
    expect(summary.body.data).toMatchObject({ due: 2, unseen: 0 })

    const queue = async (query: Record<string, string | number>) => {
      const res = await authed(api.get('/api/typing/queue')).query({ bookCode: code, mode: 'follow', ...query })
      expect(res.status).toBe(200)
      return res.body.data.words as Array<{ id: string; practiced: boolean }>
    }
    const smart = await queue({ source: 'smart', count: 4 })
    expect(smart.map(word => word.id)).toEqual([longDue.id, slightlyDue.id])

    const favorite = await queue({ source: 'favorite', count: 4 })
    expect(favorite).toMatchObject([{ id: screened.id, practiced: true }])

    await prisma.learnerWordMark.deleteMany({ where: { learnerId, wordId: screened.id } })
  })

  it('marks practiced words in the smart session and sends a failed screening word back', async () => {
    const stamp = Date.now()
    const code = `it-screen-${stamp}`
    const book = await prisma.book.create({
      data: { id: bookContentId(code), name: `筛选测试书 ${stamp}`, code, level: 'test', wordCount: 2, isFree: true }
    })
    const [fresh, failed] = await Promise.all(
      ['fresh', 'failed'].map(word =>
        prisma.vocabulary.create({
          data: { id: vocabularyContentId(`${word}-${stamp}`), word: `${word}-${stamp}`, meaning: word }
        })
      )
    )
    await prisma.bookVocabulary.createMany({
      data: [fresh, failed].map((word, index) => ({
        bookId: book.id,
        wordId: word.id,
        sortOrder: index,
        meaning: word.meaning
      }))
    })

    const screened = await authed(api.post('/api/screening/answer')).send({
      bookCode: code,
      wordId: failed.id,
      skill: 'reading',
      firstTryCorrect: false,
      eventuallyCorrect: false
    })
    expect(screened.body.data).toMatchObject({ grade: 'again', inWrongBook: true })

    const session = await authed(
      api.get(`/api/books/${code}/session`).query({ count: 2, mode: 'smart', type: 'reading' })
    )
    expect(session.status).toBe(200)
    const words = session.body.data.words as Array<{ id: string; practiced?: boolean }>
    expect(words.map(word => [word.id, word.practiced])).toEqual([
      [failed.id, true],
      [fresh.id, false]
    ])
  })

  it('settles an unfinished review session with the time it was answered', async () => {
    const stamp = Date.now()
    const word = await prisma.vocabulary.create({
      data: { id: vocabularyContentId(`late-${stamp}`), word: `late-${stamp}`, meaning: 'late' }
    })
    const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000)
    const stat = {
      practiceCount: 3,
      correctCount: 3,
      stability: 3,
      difficulty: 5,
      reps: 3,
      fsrsState: 'Review',
      lastReview: daysAgo(36),
      lastPractice: daysAgo(36),
      due: daysAgo(33)
    }
    await prisma.vocabularyStat.create({ data: { learnerId, wordId: word.id, type: 'reading', ...stat } })
    await prisma.typingModeStat.create({ data: { learnerId, wordId: word.id, mode: 'follow', ...stat } })
    const answeredAt = daysAgo(30)
    const { recordDailyReviewAttemptInTx, settleDailyReviews } = await import('../services/daily-review.service')
    const attempt = { learnerId, wordId: word.id, isCorrect: true, hadPriorPractice: true, now: answeredAt }
    await prisma.$transaction(async tx => {
      await recordDailyReviewAttemptInTx(tx, { ...attempt, skill: 'reading' })
      await recordDailyReviewAttemptInTx(tx, { ...attempt, skill: 'typing', mode: 'follow' })
    })
    expect(await settleDailyReviews(learnerId, { wordIds: [word.id] })).toBe(2)

    const settled = [
      await prisma.vocabularyStat.findFirstOrThrow({ where: { learnerId, wordId: word.id, type: 'reading' } }),
      await prisma.typingModeStat.findFirstOrThrow({ where: { learnerId, wordId: word.id, mode: 'follow' } })
    ]
    for (const after of settled) {
      expect(after.lastReview).toEqual(answeredAt)
      expect(todayKey(after.due!)).toBe(todayKey(new Date(answeredAt.getTime() + after.scheduledDays * 86_400_000)))
    }
  })

  it('bounds SQL per answer and preserves concurrent attempts, schedules and rollback', async () => {
    const db = new PrismaClient({
      datasourceUrl: testUrl(TEST_BASE_URL, schema),
      log: [{ level: 'query', emit: 'event' }]
    })
    let statements = 0
    db.$on('query', event => {
      if (/^(SELECT|INSERT|UPDATE|DELETE|WITH)\b/i.test(event.query.trim())) statements++
    })
    const { practice } = await import('../services/training.service')
    const { submitTypingAnswer } = await import('../services/typing.service')
    const learner = await db.learner.create({
      data: { name: 'sql-count', account: { create: { username: 'sql-count', passwordHash: 'unused' } } }
    })
    const wordId = vocabularyContentId('sql-count')
    const where = { learnerId: learner.id, wordId }
    await db.vocabulary.create({ data: { id: wordId, word: 'sql-count', meaning: 'test' } })
    const txSpy = vi.spyOn(prisma, '$transaction').mockImplementation(db.$transaction.bind(db))
    try {
      const answer = () => practice(learner.id, { wordId, type: 'reading', isCorrect: true })
      statements = 0
      await answer()
      const reading = statements
      statements = 0
      await submitTypingAnswer(learner.id, wordId, true, 'follow')
      const typing = statements
      console.info(`SQL per new answer: reading=${reading}, follow=${typing}`)
      await Promise.all([answer(), answer()])
      const daily = () => db.dailyWordReview.findFirstOrThrow({ where: { ...where, skill: 'reading' } })
      expect(await daily()).toMatchObject({ attempts: 3, correctCount: 3, dailyScore: 80 })
      expect(await db.trainingRecord.count({ where })).toBe(3)
      expect(await db.vocabularyStat.findFirst({ where })).toMatchObject({ practiceCount: 3, due: expect.any(Date) })
      // 在最后一次调度写入时失败，之前的日行、词分和流水必须一起回滚。
      const before = await db.wordScore.findFirst({ where })
      await db.$executeRaw`ALTER TABLE zy_usr_vocabulary_stat ADD CONSTRAINT test_attempt_cap CHECK (practice_count < 4) NOT VALID`
      try {
        await expect(answer()).rejects.toThrow()
      } finally {
        await db.$executeRaw`ALTER TABLE zy_usr_vocabulary_stat DROP CONSTRAINT test_attempt_cap`
      }
      expect((await daily()).attempts).toBe(3)
      expect(await db.wordScore.findFirst({ where })).toEqual(before)
      expect(await db.trainingRecord.count({ where })).toBe(3)
      expect([reading, typing]).toEqual([3, 3])
    } finally {
      txSpy.mockRestore()
      await db.user.delete({ where: { id: learner.accountId } })
      await db.$disconnect()
    }
  })

  it('coalesces new-word score hints, rejects stale hints and recovers after memory loss', async () => {
    const { loadQueueDaily, drainScoreJob, recoverScoreJobs, stopScoreJobs, scoreJobMetrics } =
      await import('../services/queue-settlement')
    await stopScoreJobs()
    const student = await prisma.learner.create({
      data: { name: 'recover', account: { create: { username: 'recover-test', passwordHash: 'unused' } } }
    })
    const now = new Date('2025-02-01T03:00:00Z')
    const ids = ['recover-a', 'recover-b', 'recover-c'].map(name => vocabularyContentId(name))
    const keys = ids.map(wordId => ({ learnerId: student.id, wordId }))
    try {
      await prisma.vocabulary.createMany({ data: ids.map(id => ({ id, word: id, meaning: id })) })
      await prisma.vocabularyStat.createMany({ data: keys.map(key => ({ ...key, type: 'reading', practiceCount: 1 })) })
      await prisma.dailyWordReview.createMany({ data: keys.map(key => ({
        ...key, skill: 'reading', date: todayKey(now), attempts: 1, correctCount: 1, firstTryCorrect: true,
        lastCorrect: true, dailyScore: 60, updatedAt: now
      })) })
      const load = () => loadQueueDaily(student.id, 'session_lazy', new Set(ids), 'reading', now)
      await Promise.all([load(), load()])
      expect(scoreJobMetrics()).toContain('study_score_queue_learners 1')
      const pending = () => prisma.dailyWordReview.count({ where: { learnerId: student.id, scoreSettledAt: null } })
      expect(await pending()).toBe(3)
      // 入队后重新作答或改错，不得按旧快照落分。
      await prisma.dailyWordReview.updateMany({ where: keys[1], data: { updatedAt: new Date(+now + 1000) } })
      await prisma.dailyWordReview.updateMany({ where: keys[2], data: { lastCorrect: false, updatedAt: now } })
      await Promise.all([drainScoreJob(), drainScoreJob()])
      expect(await pending()).toBe(2)
      await stopScoreJobs()
      await recoverScoreJobs(new Date(+now + 3600_000))
      await drainScoreJob()
      expect(await pending()).toBe(1)
      expect(await prisma.vocabularyStat.count({
        where: { learnerId: student.id, score: 60, scoreSuccesses: 1, practiceCount: 1 }
      })).toBe(2)
      expect(await prisma.dailyWordReview.findFirst({ where: keys[2] })).toMatchObject({ scoreSettledAt: null })
    } finally {
      await stopScoreJobs()
      await prisma.user.delete({ where: { id: student.accountId } })
    }
  })

  it('settles ten follow words in a bounded SQL batch, preserving scores across days and replays', async () => {
    const db = new PrismaClient({
      datasourceUrl: testUrl(TEST_BASE_URL, schema),
      log: [{ level: 'query', emit: 'event' }]
    })
    let statements = 0
    db.$on('query', event => {
      if (/^(SELECT|INSERT|UPDATE|DELETE|WITH)\b/i.test(event.query.trim())) statements++
    })
    const { settleDailyReviewsInTx } = await import('../services/daily-review.service')
    const owner = await db.user.create({ data: { username: 'batch-score-test', passwordHash: 'unused' } })
    try {
      const student = await db.learner.create({ data: { accountId: owner.id, name: 'batch' } })
      const words = Array.from({ length: 10 }, (_, i) => `batch-follow-${i}`)
      const wordIds = words.map(word => vocabularyContentId(word))
      await db.vocabulary.createMany({ data: words.map((word, i) => ({ id: wordIds[i], word, meaning: word })) })
      const now = new Date('2026-12-30T04:00:00Z')
      const today = todayKey(now)
      const keys = wordIds.map(wordId => ({ learnerId: student.id, wordId }))
      await db.typingModeStat.createMany({
        data: keys.map(key => ({ ...key, mode: 'follow', practiceCount: 1 }))
      })
      const rows = keys.map(key => ({
        ...key, date: today, skill: 'typing', attempts: 1, correctCount: 1, lastCorrect: true,
        firstTryCorrect: true, wasReview: false, dailyScore: 60, modeStats: { follow: { attempts: 1, correct: 1 } }
      }))
      await db.dailyWordReview.createMany({ data: rows })
      const flush = () => db.$transaction(
        tx => settleDailyReviewsInTx(tx, student.id, { wordIds, now }),
        { isolationLevel: 'Serializable' }
      )
      statements = 0
      await flush()
      const batchStatements = statements
      console.info(`follow × 10: ${batchStatements} SQL statements (excluding transaction control)`)
      const where = { learnerId: student.id }
      expect(await db.wordScore.count({ where: { ...where, score: 2, todayScore: 6 } })).toBe(10)
      expect(await db.dailyWordReview.count({ where: { ...where, scoreSettledAt: now } })).toBe(10)
      await flush()
      expect(await db.typingModeStat.count({ where: { ...where, score: 18, scoreSuccesses: 1 } })).toBe(10)
      await db.dailyWordReview.createMany({
        data: [1, 2].map(days => ({ ...rows[0], date: addDaysToKey(today, days) }))
      })
      await db.$transaction(tx => settleDailyReviewsInTx(tx, student.id, {
        wordIds, now: new Date(now.getTime() + 2 * 86400000)
      }), { isolationLevel: 'Serializable' })
      expect(await db.typingModeStat.findFirst({ where: keys[0] })).toMatchObject({
        score: 24, scoreSuccesses: 3, practiceCount: 1
      })
      expect(batchStatements).toBe(2)
    } finally {
      await db.user.delete({ where: { id: owner.id } })
      await db.$disconnect()
    }
  })

  it('completes a session in two statements and keeps progress, streak and scores consistent', async () => {
    const db = new PrismaClient({
      datasourceUrl: testUrl(TEST_BASE_URL, schema),
      log: [{ level: 'query', emit: 'event' }]
    })
    let statements = 0
    db.$on('query', event => {
      if (/^(SELECT|INSERT|UPDATE|DELETE|WITH)\b/i.test(event.query.trim())) statements++
    })
    const { completeBookSession, getSessionWords } = await import('../services/coverage.service')
    const { practice } = await import('../services/training.service')
    const code = 'it-complete-batch'
    const bookId = bookContentId(code)
    // 超过 100 词，覆盖大词书的关联过滤。
    const words = Array.from({ length: 101 }, (_, i) => (i === 0 ? 'batch phrase' : `batchword${i}`))
    const ids = words.map(word => vocabularyContentId(word))
    const student = await db.learner.create({
      data: { name: 'complete', account: { create: { username: 'complete-batch', passwordHash: 'unused' } } }
    })
    const today = todayKey()
    const where = { learnerId: student.id }
    try {
      await db.book.create({ data: { id: bookId, name: code, code, level: 'test', wordCount: 101, isFree: true } })
      await db.vocabulary.createMany({ data: words.map((word, i) => ({ id: ids[i], word, meaning: word })) })
      await db.bookVocabulary.createMany({ data: ids.map((wordId, sortOrder) => ({ bookId, wordId, sortOrder })) })
      await db.dailyStudyLog.create({ data: { ...where, date: addDaysToKey(today, -1), wordCount: 3, streak: 4 } })
      const old = new Date(Date.now() - 10 * 86_400_000)
      await db.vocabularyStat.create({ data: {
        ...where, wordId: ids[2], type: 'reading', practiceCount: 2, correctCount: 2, reps: 2,
        stability: 3, difficulty: 5, fsrsState: 'Review', lastReview: old, lastPractice: old, due: old
      } })
      for (const wordId of ids.slice(0, 3)) await practice(student.id, { wordId, type: 'reading', isCorrect: true })
      await completeBookSession(student.id, code, [])
      const txSpy = vi.spyOn(prisma, '$transaction').mockImplementation(db.$transaction.bind(db))
      try {
        statements = 0
        expect(await completeBookSession(student.id, code, ids.slice(0, 2))).toMatchObject({
          newlyCovered: 2, newlyCoveredWords: 1, newlyCoveredPhrases: 1, cycleReset: false,
          dailyWordCount: 1, dailyPhraseCount: 1, streak: 5
        })
        expect(statements).toBe(2)
      } finally {
        txSpy.mockRestore()
      }
      // 取词把待结算的复习词交给后台队列；排空队列后再按新状态断言。
      const session = await getSessionWords(student.id, code, 5, 'smart', 'reading')
      const { drainScoreJob } = await import('../services/queue-settlement')
      await drainScoreJob()
      expect(session.progress).toMatchObject({ wordCount: 101, practicedCount: 3, practicedPhraseCount: 1 })
      expect(await db.vocabularyStat.findFirst({ where: { ...where, wordId: ids[2] } }))
        .toMatchObject({ practiceCount: 3, reps: 3, score: 60 })
      const both = await Promise.all([1, 2].map(() => completeBookSession(student.id, code, ids)))
      expect(both.map(r => r.newlyCovered).sort((a, b) => a - b)).toEqual([0, 99])
      expect(both.every(r => r.cycleReset)).toBe(true)
      expect(await db.dailyStudyLog.findFirst({ where: { ...where, date: today } }))
        .toMatchObject({ wordCount: 100, phraseCount: 1, streak: 5 })
      expect((await db.bookStudyProgress.findFirstOrThrow({ where })).practicedWordIds).toEqual(ids)
      expect(await db.dailyWordReview.count({ where: { ...where, scoreSettledAt: null } })).toBe(0)
    } finally {
      await db.user.delete({ where: { id: student.accountId } })
      await db.bookVocabulary.deleteMany({ where: { bookId } })
      await db.book.deleteMany({ where: { id: bookId } })
      await db.$disconnect()
    }
  })

  it('counts spelling from memory as recognition, once per day', async () => {
    const stamp = Date.now()
    const [word, other] = await Promise.all(
      ['spelled', 'misread'].map(name =>
        prisma.vocabulary.create({
          data: { id: vocabularyContentId(`${name}-${stamp}`), word: `${name}-${stamp}`, meaning: name }
        })
      )
    )
    const type = async (wordId: string, mode: string) => {
      await authed(api.post('/api/typing/answer')).send({ wordId, mode, isCorrect: true }).expect(200)
      await authed(api.post('/api/typing/reviews/flush')).send({}).expect(200)
    }
    const reading = () => prisma.vocabularyStat.findFirst({ where: { learnerId, wordId: word.id, type: 'reading' } })
    const score = async (wordId: string) =>
      (await prisma.wordScore.findUnique({ where: { learnerId_wordId: { learnerId, wordId } } }))?.score

    // 跟写是照着打：只充拼写（权重 0.3，首次 18），不安排认读复习。
    await type(word.id, 'follow')
    expect(await reading()).toBeNull()
    expect(await score(word.id)).toBe(2)

    // 同一天再默写对：拼写补记分，认读记一次答对并排好下次复习。
    await type(word.id, 'dictation')
    const credited = await reading()
    expect(credited).toMatchObject({ score: 60, scoreSuccesses: 1, practiceCount: 1 })
    expect(credited!.due!.getTime()).toBeGreaterThan(Date.now())
    expect(await score(word.id)).toBe(60)

    // 之后当天再认对一次，认读分不再重复涨。
    const { settleDailyReviews } = await import('../services/daily-review.service')
    await authed(api.post('/api/training/practice')).send({ wordId: word.id, type: 'reading', isCorrect: true }).expect(200)
    await settleDailyReviews(learnerId, { wordIds: [word.id] })
    expect((await reading())?.score).toBe(60)
    expect(await score(word.id)).toBe(60)

    // 拼对之后认错了，认读照常扣分。
    await type(other.id, 'dictation')
    await authed(api.post('/api/training/practice')).send({ wordId: other.id, type: 'reading', isCorrect: false }).expect(200)
    await settleDailyReviews(learnerId, { wordIds: [other.id], settleOnlyFinished: false })
    expect(await score(other.id)).toBe(51)

    await prisma.dailyWordReview.deleteMany({ where: { learnerId, wordId: { in: [word.id, other.id] } } })
    await prisma.wordScore.deleteMany({ where: { learnerId, wordId: { in: [word.id, other.id] } } })
    await prisma.vocabularyStat.deleteMany({ where: { learnerId, wordId: { in: [word.id, other.id] } } })
    await prisma.typingModeStat.deleteMany({ where: { learnerId, wordId: { in: [word.id, other.id] } } })
    await prisma.learnerWordMark.deleteMany({ where: { learnerId, wordId: { in: [word.id, other.id] } } })
  })

  it('backfills historical scores once per rule version without overwriting live practice', async () => {
    const { backfillWord, runWordScoreBackfillOnce, BACKFILL_VERSION_KEY, WORD_SCORE_RULE_VERSION } =
      await import('../services/word-score-backfill')
    const stamp = Date.now()
    const word = await prisma.vocabulary.create({
      data: { id: vocabularyContentId(`backfill-${stamp}`), word: `backfill-${stamp}`, meaning: 'backfill' }
    })
    const key = { learnerId_wordId: { learnerId, wordId: word.id } }
    const score = async () => (await prisma.wordScore.findUnique({ where: key }))?.score
    const breakScore = () => prisma.wordScore.update({ where: key, data: { score: 5 } })
    await authed(api.post('/api/typing/answer')).send({ wordId: word.id, mode: 'dictation', isCorrect: true }).expect(200)
    await authed(api.post('/api/typing/reviews/flush')).send({}).expect(200)
    expect(await score()).toBe(60)

    // 启动时跑一次：旧分数被重算，版本记下来；下次启动不再重跑。
    await prisma.systemSetting.deleteMany({ where: { key: BACKFILL_VERSION_KEY } })
    await breakScore()
    expect(await runWordScoreBackfillOnce()).toMatchObject({ failed: 0 })
    expect(await score()).toBe(60)
    const marker = await prisma.systemSetting.findUnique({ where: { key: BACKFILL_VERSION_KEY } })
    expect(marker?.value).toBe(WORD_SCORE_RULE_VERSION)
    await breakScore()
    expect(await runWordScoreBackfillOnce()).toBeNull()
    expect(await score()).toBe(5)

    // 回填途中学生又认错了这个词：回填要重读重算，不能按旧数据写回去。
    await authed(api.post('/api/training/practice')).send({ wordId: word.id, type: 'reading', isCorrect: true }).expect(200)
    const { todayKey: today } = await import('../utils/date-key')
    const readingId = { learnerId, wordId: word.id, type: 'reading' }
    let commit: () => void = () => {}
    let answered: () => void = () => {}
    const hold = new Promise<void>(resolve => { commit = resolve })
    const written = new Promise<void>(resolve => { answered = resolve })
    const live = prisma.$transaction(async tx => {
      await tx.dailyWordReview.update({
        where: { learnerId_wordId_skill_date: { learnerId, wordId: word.id, skill: 'reading', date: today() } },
        data: { firstTryCorrect: false, lastCorrect: false, scoreSettledAt: new Date() }
      })
      await tx.vocabularyStat.update({ where: { learnerId_wordId_type: readingId }, data: { practiceCount: { increment: 1 } } })
      answered()
      await hold
    }, { isolationLevel: 'Serializable' })
    await written
    const running = backfillWord(learnerId, word.id)
    await new Promise(resolve => setTimeout(resolve, 500))
    commit()
    await live
    await running
    const reading = await prisma.vocabularyStat.findUnique({ where: { learnerId_wordId_type: readingId } })
    expect(reading?.score).toBe(0)

    await prisma.dailyWordReview.deleteMany({ where: { learnerId, wordId: word.id } })
    await prisma.wordScore.deleteMany({ where: { learnerId, wordId: word.id } })
    await prisma.vocabularyStat.deleteMany({ where: { learnerId, wordId: word.id } })
    await prisma.typingModeStat.deleteMany({ where: { learnerId, wordId: word.id } })
    await prisma.trainingRecord.deleteMany({ where: { learnerId, wordId: word.id } })
    await prisma.learnerWordMark.deleteMany({ where: { learnerId, wordId: word.id } })
  })

  it('stops new words at the daily limit until one more group is requested', async () => {
    const stamp = Date.now()
    const code = `it-limit-${stamp}`
    const book = await prisma.book.create({
      data: { id: bookContentId(code), name: `新词上限测试书 ${stamp}`, code, level: 'test', wordCount: 2, isFree: true }
    })
    const createWord = (word: string) =>
      prisma.vocabulary.create({ data: { id: vocabularyContentId(word), word, meaning: word } })
    const fresh = await Promise.all([createWord(`fresh-a-${stamp}`), createWord(`fresh-b-${stamp}`)])
    await prisma.bookVocabulary.createMany({
      data: fresh.map((word, index) => ({ bookId: book.id, wordId: word.id, sortOrder: index, meaning: word.meaning }))
    })

    const learned = await Promise.all(
      Array.from({ length: 30 }, (_, index) => createWord(`learned-${index}-${stamp}`))
    )
    // 用口语技能造当天记录，不影响其它用例的认读和拼读。
    const rows = learned.map(word => ({ learnerId, wordId: word.id, skill: 'speaking', date: todayKey() }))
    await prisma.dailyWordReview.createMany({ data: rows.slice(0, 29) })
    // 快速筛选写的行带 settledAt，不占新词名额。
    await prisma.dailyWordReview.create({ data: { ...rows[29], settledAt: new Date() } })

    const session = (extra: Record<string, string> = {}) =>
      authed(api.get(`/api/books/${code}/session`)).query({ count: 5, mode: 'smart', type: 'speaking', ...extra })

    const oneLeft = await session()
    expect(oneLeft.body.data.words).toHaveLength(1)
    expect(oneLeft.body.data.newLimitReached).toBe(false)

    await prisma.dailyWordReview.update({
      where: { learnerId_wordId_skill_date: { ...rows[29] } },
      data: { settledAt: null }
    })
    const full = await session()
    expect(full.body.data.words).toHaveLength(0)
    expect(full.body.data.newLimitReached).toBe(true)

    const extra = await session({ extraNew: '1' })
    expect(extra.body.data.words).toHaveLength(2)

    await prisma.dailyWordReview.deleteMany({ where: { learnerId, skill: 'speaking' } })
  })

  it('runs the typing queue, answer, mark and list flow', async () => {
    const queue = await authed(api.get('/api/typing/queue')).query({
      bookCode,
      source: 'smart',
      mode: 'follow',
      count: 2
    })
    expect(queue.status).toBe(200)
    const words = queue.body.data.words as Array<{ id: string }>
    expect(words.length).toBeGreaterThan(0)

    const wordId = words[0].id
    const answered = await authed(api.post('/api/typing/answer')).send({
      wordId,
      isCorrect: true,
      mode: 'follow'
    })
    expect(answered.status).toBe(200)

    const stat = await prisma.typingModeStat.findUnique({
      where: { learnerId_wordId_mode: { learnerId, wordId, mode: 'follow' } }
    })
    expect(stat).not.toBeNull()

    const marked = await authed(api.put('/api/typing/marks')).send({
      wordId,
      favorite: true
    })
    expect(marked.status).toBe(200)
    const mark = await prisma.learnerWordMark.findUnique({
      where: { learnerId_wordId: { learnerId, wordId } }
    })
    expect(mark?.favorite).toBe(true)

    // 用户自建词单已移除，接口不再存在。
    const listCreate = await authed(api.post('/api/typing/lists')).send({
      name: '集成测试词表',
      text: 'zebra yellow'
    })
    expect(listCreate.status).toBe(404)

    const lists = await authed(api.get('/api/typing/lists'))
    expect(lists.status).toBe(404)
  })

  it('builds a past week report and queues the stuck words for dictation', async () => {
    const text = `stuck-${Date.now()}`
    const word = await prisma.vocabulary.create({
      data: { id: vocabularyContentId(text), word: text, meaning: '卡住的词' }
    })
    const weekStart = addDaysToKey(weekStartOf(todayKey()), -21)
    await prisma.dailyWordReview.create({
      data: { learnerId, wordId: word.id, skill: 'writing', date: weekStart, attempts: 3, correctCount: 1, wasReview: true }
    })
    await prisma.typingSessionLog.create({
      data: { learnerId, date: weekStart, durationMs: 120_000, typedChars: 9, correctChars: 9, itemCount: 1, correctCount: 1, kind: 'words' }
    })

    const report = await authed(api.get('/api/stats/weekly-report')).query({ week: addDaysToKey(weekStart, 3) })
    expect(report.status).toBe(200)
    expect(report.body.data).toMatchObject({
      weekStart,
      isCurrent: false,
      current: { activeDays: 1, minutes: 2, practicedWords: 1, remembered: 0, accuracy: 33 },
      stuckWords: [{ wordId: word.id, word: text, wrong: 2 }],
      advice: { type: 'dictation', wordIds: [word.id] }
    })

    const queue = await authed(api.get('/api/typing/queue')).query({ source: 'list', wordIds: word.id })
    expect(queue.status).toBe(200)
    expect(queue.body.data.words.map((item: { id: string }) => item.id)).toEqual([word.id])
  })

  it('analyzes a passage after a vocabulary test and keeps word details for members', async () => {
    const pool = loadVstPool()
    const rare = pool.words.slice(8000).find(item => /^[a-z]{7,}$/.test(item.word))!.word
    const text = `We like the ${rare} and we like the ${rare}. This is a good day for you and me.`
    const analyze = () => authed(api.post('/api/reading/analyze')).send({ text })

    expect((await authed(api.post('/api/reading/analyze')).send({ text: 'too short' })).status).toBe(400)
    expect((await analyze()).body.data).toEqual({ needTest: true })

    // 认识前 3000 个难度位置的词，之后都选「不认识」。
    const answers = Array.from({ length: 60 }, (_, index) => {
      const position = index * 180
      const known = position < 3000
      return { index, word: pool.words[position].word, optionIndex: known ? 0 : -1, isCorrect: known }
    })
    await prisma.vstSession.create({
      data: { learnerId, mode: 'reading', flow: 'normal', status: 'completed', answers, finishedAt: new Date() }
    })

    const free = await analyze()
    expect(free.status).toBe(200)
    expect(free.body.data).toMatchObject({ needTest: false, locked: true, unknownWords: [], lists: [] })
    expect(free.body.data.coverage).toBeLessThan(100)

    const grant = await prisma.entitlementGrant.create({
      data: { accountId: accountUserId, permissionKey: 'english.books.all', sourceType: 'admin' }
    })
    const member = await analyze()
    await prisma.entitlementGrant.delete({ where: { id: grant.id } })
    await prisma.vstSession.deleteMany({ where: { learnerId } })
    expect(member.body.data.locked).toBe(false)
    expect(member.body.data.unknownWords).toEqual([expect.objectContaining({ word: rare, count: 2 })])
    expect(member.body.data.lists.length).toBeGreaterThan(0)
  })

  it('runs the typing activity, history, session and built-in article flow', async () => {
    const today = new Date().toISOString().slice(0, 10)

    const activity = await authed(api.post('/api/typing/activity')).send({ count: 1 })
    expect(activity.status).toBe(200)
    expect(activity.body.data.recorded).toBe(1)

    const session = await authed(api.post('/api/typing/sessions')).send({
      date: today,
      durationMs: 1000,
      typedChars: 10,
      correctChars: 9,
      itemCount: 1,
      correctCount: 1,
      kind: 'words'
    })
    expect(session.status).toBe(201)

    const history = await authed(api.get('/api/typing/history')).query({
      end: today,
      days: 7
    })
    expect(history.status).toBe(200)

    // 用户自建文章已移除：只保留内置短文列表、练习与复习。
    const articles = await authed(api.get('/api/typing/articles'))
    expect(articles.status).toBe(200)
    expect(articles.body.data.length).toBeGreaterThan(0)
    expect(articles.body.data.every((item: { builtin?: boolean }) => item.builtin === true)).toBe(true)
    const articleId = String(articles.body.data[0].id)

    const due = await authed(api.get('/api/typing/articles/due')).query({ count: 10 })
    expect(due.status).toBe(200)

    const article = await authed(api.get(`/api/typing/articles/${encodeURIComponent(articleId)}`))
    expect(article.status).toBe(200)
    expect(String(article.body.data.body).length).toBeGreaterThan(0)

    const sentence = article.body.data.sentences[0]
    const answeredArticle = await authed(api.post('/api/typing/articles/answer')).send({
      articleKey: sentence.articleKey,
      sentenceIndex: sentence.index,
      isCorrect: true,
      linear: true
    })
    expect(answeredArticle.status).toBe(200)

    const createArticle = await authed(api.post('/api/typing/articles')).send({
      title: '集成测试短文',
      body: 'This is a test sentence.',
      translation: ''
    })
    expect(createArticle.status).toBe(404)

    const updateArticle = await authed(
      api.put(`/api/typing/articles/${encodeURIComponent(articleId)}`)
    ).send({ body: 'Changed sentence.', translation: '' })
    expect(updateArticle.status).toBe(404)

    const preview = await authed(
      api.post(`/api/typing/articles/${encodeURIComponent(articleId)}/preview`)
    ).send({ body: 'Changed sentence.', translation: '' })
    expect(preview.status).toBe(404)

    const removed = await authed(
      api.delete(`/api/typing/articles/${encodeURIComponent(articleId)}`)
    )
    expect(removed.status).toBe(404)
  })

  it('runs the chat send, history, quota and SSE stream flow', async () => {
    const sent = await authed(api.post('/api/chat/send')).send({
      content: 'hello',
      bookCode,
      mode: 'free'
    })
    expect(sent.status).toBe(200)
    expect(sent.body.success).toBe(true)
    expect(typeof sent.body.data.aiResponse).toBe('string')
    expect(sent.body.data.aiResponse.length).toBeGreaterThan(0)

    const history = await authed(api.get('/api/chat/history')).query({ page: 1, limit: 10 })
    expect(history.status).toBe(200)
    expect(history.body.data.length).toBeGreaterThanOrEqual(2)

    const quota = await authed(api.get('/api/chat/quota'))
    expect(quota.status).toBe(200)
    expect(typeof quota.body.data.remaining).toBe('number')

    const streamed = await authed(api.post('/api/chat/stream')).send({
      content: 'hello again',
      bookCode,
      mode: 'free'
    })
    expect(streamed.status).toBe(200)
    expect(String(streamed.headers['content-type'])).toContain('text/event-stream')
    expect(streamed.text).toContain('event: token')
    expect(streamed.text).toContain('event: done')

    const doneMatch = streamed.text.match(/event: done\ndata: (.*)\n\n/)
    expect(doneMatch).not.toBeNull()
    const done = JSON.parse(doneMatch![1]) as {
      fullText: string
      usedFallback: boolean
    }
    expect(done.fullText.length).toBeGreaterThan(0)
    expect(done.usedFallback).toBe(true)
  })

  it('serves profile, vocab and book helper endpoints', async () => {
    const profile = await authed(api.get('/api/auth/profile'))
    expect(profile.status).toBe(200)
    expect(profile.body.data.username).toBeTruthy()

    const renamed = await authed(api.put('/api/auth/profile')).send({ displayName: '集成测试昵称' })
    expect(renamed.status).toBe(200)
    expect(renamed.body.user.displayName).toBe('集成测试昵称')
    const invalidName = await authed(api.put('/api/auth/profile')).send({ displayName: '   ' })
    expect(invalidName.status).toBe(400)

    const vocab = await authed(api.get('/api/vocab')).query({ page: 1, limit: 2 })
    expect(vocab.status).toBe(200)
    expect(Array.isArray(vocab.body.data)).toBe(true)

    const randomWords = await authed(api.get('/api/vocab/random')).query({ count: 2 })
    expect(randomWords.status).toBe(200)
    expect(Array.isArray(randomWords.body.data)).toBe(true)

    const stats = await authed(api.get('/api/vocab/stats'))
    expect(stats.status).toBe(200)

    const randomBookWords = await authed(
      api.get(`/api/books/${bookCode}/random`).query({ count: 2 })
    )
    expect(randomBookWords.status).toBe(200)
    expect(randomBookWords.body.data.length).toBeGreaterThan(0)

    const due = await authed(api.get(`/api/books/${bookCode}/due-count`))
    expect(due.status).toBe(200)
    expect(typeof due.body.data.dueCount).toBe('number')

    const progress = await authed(api.get(`/api/books/${bookCode}/progress`))
    expect(progress.status).toBe(200)
  })

  it('stores book preferences per learner', async () => {
    const initial = await authed(api.get('/api/books/preferences'))
    expect(initial.status).toBe(200)
    expect(initial.body.data).toEqual({ activeBookCode: '', unitBookCode: '' })

    const activeOnly = await authed(api.put('/api/books/preferences')).send({
      activeBookCode: bookCode
    })
    expect(activeOnly.status).toBe(200)
    expect(activeOnly.body.data).toEqual({ activeBookCode: bookCode, unitBookCode: '' })

    const withUnit = await authed(api.put('/api/books/preferences')).send({
      unitBookCode: bookCode
    })
    expect(withUnit.status).toBe(200)
    expect(withUnit.body.data).toEqual({ activeBookCode: bookCode, unitBookCode: bookCode })

    const clearedUnit = await authed(api.put('/api/books/preferences')).send({
      unitBookCode: ''
    })
    expect(clearedUnit.status).toBe(200)
    expect(clearedUnit.body.data).toEqual({ activeBookCode: bookCode, unitBookCode: '' })

    const invalidCode = await authed(api.put('/api/books/preferences')).send({
      activeBookCode: 'not-a-real-book'
    })
    expect(invalidCode.status).toBe(400)
    expect(invalidCode.body.code).toBe('INVALID_REQUEST')

    const emptyBody = await authed(api.put('/api/books/preferences')).send({})
    expect(emptyBody.status).toBe(400)

    const noAuth = await api.get('/api/books/preferences')
    expect(noAuth.status).toBe(401)

    const created = await authed(api.post('/api/auth/students')).send({ name: '偏好隔离学生' })
    expect(created.status).toBe(201)
    const otherLearnerId = String(created.body.learner.id)
    const activated = await authed(api.put('/api/auth/students/active')).send({
      studentId: otherLearnerId
    })
    expect(activated.status).toBe(200)
    const otherLearnerPrefs = await authed(api.get('/api/books/preferences'))
    expect(otherLearnerPrefs.status).toBe(200)
    expect(otherLearnerPrefs.body.data).toEqual({ activeBookCode: '', unitBookCode: '' })
    await authed(api.put('/api/auth/students/active')).send({ studentId: learnerId })

    const restored = await authed(api.get('/api/books/preferences'))
    expect(restored.status).toBe(200)
    expect(restored.body.data).toEqual({ activeBookCode: bookCode, unitBookCode: '' })

    const archived = await authed(api.delete(`/api/auth/students/${otherLearnerId}`))
    expect(archived.status).toBe(200)
  })

  it('creates, renames and archives a student', async () => {
    const created = await authed(api.post('/api/auth/students')).send({ name: '第二个学生' })
    expect(created.status).toBe(201)
    const studentId = String(created.body.learner.id)

    const renamed = await authed(api.put(`/api/auth/students/${studentId}`)).send({
      name: '改名学生'
    })
    expect(renamed.status).toBe(200)
    expect(renamed.body.learner.name).toBe('改名学生')

    const archived = await authed(api.delete(`/api/auth/students/${studentId}`))
    expect(archived.status).toBe(200)
  })

  it('serves Chinese/library endpoints and enforces admin/speech/tts boundaries', async () => {
    const meta = await api.get('/api/chinese/meta')
    expect(meta.status).toBe(200)

    const library = await authed(api.get('/api/chinese/library')).query({ limit: 5 })
    expect(library.status).toBe(200)

    const courses = await authed(api.get('/api/chinese/courses'))
    expect(courses.status).toBe(200)
    expect(Array.isArray(courses.body)).toBe(true)

    const resources = await authed(api.get('/api/chinese/resources'))
    expect(resources.status).toBe(200)

    const drafts = await authed(api.get('/api/chinese/drafts'))
    expect(drafts.status).toBe(403)

    const admin = await authed(api.get('/api/admin/vocabulary/missing/summary'))
    expect(admin.status).toBe(403)

    const asrConfig = await authed(api.get('/api/speech/asr/config'))
    expect(asrConfig.status).toBe(200)

    const ttsNoAuth = await api.get('/api/tts')
    expect(ttsNoAuth.status).toBe(401)

    const ttsMissing = await authed(api.get('/api/tts'))
    expect(ttsMissing.status).toBe(400)

    const transcribeInvalid = await authed(api.post('/api/speech/transcribe')).send({})
    expect(transcribeInvalid.status).toBe(400)
  })

  it('returns 401/403/404/409 on the expected boundaries', async () => {
    const noAuth = await api.get(`/api/books/${bookCode}/session`)
    expect(noAuth.status).toBe(401)
    expect(noAuth.body.success).toBe(false)
    expect(noAuth.body.code).toBe('UNAUTHORIZED')

    const badToken = await api
      .get(`/api/books/${bookCode}/session`)
      .set('Authorization', 'Bearer invalid-token')
    expect(badToken.status).toBe(401)
    expect(badToken.body.code).toBe('INVALID_TOKEN')

    const missingBook = await authed(api.get('/api/books/not-a-real-book'))
    expect(missingBook.status).toBe(404)

    const lockedCode = `locked-${Date.now()}`
    const locked = await prisma.book.create({
      data: {
        id: bookContentId(lockedCode),
        name: `锁定测试书 ${Date.now()}`,
        code: lockedCode,
        level: 'test',
        wordCount: 1,
        isFree: false
      }
    })
    // 有知豆或会员的账号可进入任意词书；403 用无知豆的非会员账号验证词书锁定
    const lockedUsername = `locked_${Date.now()}`
    const lockedUser = await prisma.user.create({
      data: {
        username: lockedUsername,
        passwordHash: await hashPassword('TestPass123!'),
        plan: 'free',
        zhidou: 0,
        zhidouGrantedOn: todayKey()
      }
    })
    await prisma.learner.create({
      data: { accountId: lockedUser.id, name: '锁定测试学生' }
    })
    const lockedLogin = await api.post('/api/auth/login').send({
      username: lockedUsername,
      password: 'TestPass123!'
    })
    expect(lockedLogin.status).toBe(200)
    const lockedSession = await api
      .get(`/api/books/${locked.code}/session`)
      .set('Authorization', `Bearer ${lockedLogin.body.accessToken}`)
    expect(lockedSession.status).toBe(403)

    const username = `no_learner_${Date.now()}`
    const registered = await registerAccount(username)
    const noLearner = await api
      .get(`/api/books/${bookCode}/session`)
      .set('Authorization', `Bearer ${registered.body.accessToken}`)
    expect(noLearner.status).toBe(409)

    const draftImport = await authed(api.post('/api/chinese/drafts/import')).send({
      text: '测试导入'
    })
    expect(draftImport.status).toBe(403)

    const resourceSync = await authed(api.post('/api/chinese/resources/sync-all'))
    expect(resourceSync.status).toBe(403)
  })

  it('supports the /api/v1 alias and idempotency keys', async () => {
    const v1Books = await api.get('/api/v1/books')
    expect(v1Books.status).toBe(200)
    expect(v1Books.body.success).toBe(true)

    const idemWord = `idem-${Date.now()}`
    const word = await prisma.vocabulary.create({
      data: {
        id: vocabularyContentId(idemWord),
        word: idemWord,
        meaning: '幂等测试'
      }
    })
    const key = `idem-${Date.now()}`
    const body = { wordId: word.id, type: 'reading', isCorrect: true }

    const first = await authed(api.post('/api/training/practice'))
      .set('Idempotency-Key', key)
      .send(body)
    const second = await authed(api.post('/api/training/practice'))
      .set('Idempotency-Key', key)
      .send(body)

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(second.headers['idempotency-replayed']).toBe('true')
    expect(second.body).toEqual(first.body)

    const stat = await prisma.vocabularyStat.findUnique({
      where: { learnerId_wordId_type: { learnerId, wordId: word.id, type: 'reading' } }
    })
    expect(stat?.practiceCount).toBe(1)
  })

  it('rotates refresh tokens and revokes device sessions', async () => {
    const username = `session_${Date.now()}`
    const registered = await registerAccount(username)
    expect(registered.status).toBe(201)

    const rotated = await api.post('/api/auth/refresh').send({
      refreshToken: registered.body.refreshToken
    })
    expect(rotated.status).toBe(200)
    expect(rotated.body.refreshToken).toBeTruthy()

    const reused = await api.post('/api/auth/refresh').send({
      refreshToken: registered.body.refreshToken
    })
    expect(reused.status).toBe(400)

    const sessions = await api
      .get('/api/auth/sessions')
      .set('Authorization', `Bearer ${rotated.body.accessToken}`)
    expect(sessions.status).toBe(200)
    expect(sessions.body.data).toHaveLength(1)
    expect(sessions.body.data[0].current).toBe(true)

    const logout = await api
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${rotated.body.accessToken}`)
    expect(logout.status).toBe(200)

    const revoked = await api
      .get('/api/auth/profile')
      .set('Authorization', `Bearer ${rotated.body.accessToken}`)
    expect(revoked.status).toBe(401)
    expect(revoked.body.code).toBe('SESSION_REVOKED')

    const loggedIn = await api
      .post('/api/auth/login')
      .send({ username, password: 'TestPass123!' })
    expect(loggedIn.status).toBe(200)
    const logoutAll = await api
      .post('/api/auth/logout-all')
      .set('Authorization', `Bearer ${loggedIn.body.accessToken}`)
    expect(logoutAll.status).toBe(200)
    const afterAll = await api
      .get('/api/auth/profile')
      .set('Authorization', `Bearer ${loggedIn.body.accessToken}`)
    expect(afterAll.status).toBe(401)
    expect(afterAll.body.code).toBe('SESSION_REVOKED')
  })

  it('records admin audit logs for Chinese writes', async () => {
    await prisma.user.update({ where: { id: accountUserId }, data: { isAdmin: true } })
    const patched = await authed(api.put(`/api/chinese/library/${pointId}`)).send({
      prompt: '床前明月光'
    })
    expect(patched.status).toBe(200)

    const audit = await authed(api.get('/api/admin/audit')).query({ page: 1, limit: 20 })
    expect(audit.status).toBe(200)
    expect(
      audit.body.data.items.some(
        (item: { action: string }) => item.action === 'chinese.library.patch'
      )
    ).toBe(true)
  })

  it('supports admin TOTP two-factor login', async () => {
    await prisma.user.update({
      where: { id: accountUserId },
      data: { isAdmin: true, twoFactorEnabled: false, twoFactorSecret: null }
    })

    const setup = await authed(api.post('/api/auth/2fa/setup'))
    expect(setup.status).toBe(200)
    const secret = String(setup.body.data.secret)
    expect(secret).toBeTruthy()
    expect(String(setup.body.data.qrCodeDataUrl)).toMatch(/^data:image\/png;base64,/)

    const enabled = await authed(api.post('/api/auth/2fa/enable')).send({
      code: generateTotp(secret)
    })
    expect(enabled.status).toBe(200)

    const missing = await api.post('/api/auth/login').send({
      username: accountUsername,
      password: 'TestPass123!'
    })
    expect(missing.status).toBe(400)

    const loggedIn = await api.post('/api/auth/login').send({
      username: accountUsername,
      password: 'TestPass123!',
      code: generateTotp(secret)
    })
    expect(loggedIn.status).toBe(200)
    expect(loggedIn.body.accessToken).toBeTruthy()

    const disabled = await authed(api.post('/api/auth/2fa/disable')).send({
      password: 'TestPass123!'
    })
    expect(disabled.status).toBe(200)

    const afterDisable = await api.post('/api/auth/login').send({
      username: accountUsername,
      password: 'TestPass123!'
    })
    expect(afterDisable.status).toBe(200)
  })

  it('grants and revokes entitlements through the admin API', async () => {
    const username = `ent_${Date.now()}_${Math.floor(Math.random() * 10_000)}`
    await prisma.user.create({
      data: { username, passwordHash: await hashPassword('TestPass123!') }
    })
    const login = await api.post('/api/auth/login').send({
      username,
      password: 'TestPass123!'
    })
    expect(login.status).toBe(200)
    const userToken = login.body.accessToken as string
    const userAuth = (req: request.Test) => req.set('Authorization', `Bearer ${userToken}`)

    const before = await userAuth(api.get('/api/entitlements'))
    expect(before.body.data.permissions['english.books.all']).toBeUndefined()

    const granted = await authed(api.post('/api/admin/entitlements/grant')).send({
      username,
      permissionKeys: ['english.books.all', 'english.games'],
      endsAt: new Date(Date.now() + 86_400_000).toISOString()
    })
    expect(granted.status).toBe(200)

    const after = await userAuth(api.get('/api/entitlements'))
    expect(after.body.data.permissions['english.books.all']).toMatchObject({ active: true })
    expect(after.body.data.permissions['english.games']).toMatchObject({ active: true })

    const revoked = await authed(api.post('/api/admin/entitlements/revoke')).send({
      username,
      permissionKey: 'english.books.all'
    })
    expect(revoked.status).toBe(200)

    const final = await userAuth(api.get('/api/entitlements'))
    expect(final.body.data.permissions['english.books.all']).toBeUndefined()
    expect(final.body.data.permissions['english.games']).toMatchObject({ active: true })
  })

  it('runs the class group, invite join, VIP code and daily zhidou flow', async () => {
    const settings = await authed(api.get('/api/admin/settings'))
    expect(settings.status).toBe(200)
    expect(typeof settings.body.data.classDailyZhidou).toBe('number')
    const putSettings = await authed(api.put('/api/admin/settings')).send({
      classDailyZhidou: 222
    })
    expect(putSettings.status).toBe(200)
    expect(putSettings.body.data.classDailyZhidou).toBe(222)

    const stamp = Date.now()
    async function createUser(username: string) {
      const created = await prisma.user.create({
        data: { username, passwordHash: await hashPassword('TestPass123!') }
      })
      const login = await api.post('/api/auth/login').send({
        username,
        password: 'TestPass123!'
      })
      expect(login.status).toBe(200)
      return { userId: created.id, token: String(login.body.accessToken) }
    }
    const ownerUsername = `cls_owner_${stamp}`
    const owner = await createUser(ownerUsername)
    const ownerToken = owner.token
    const ownerUserId = owner.userId
    const ownerAuth = (req: request.Test) => req.set('Authorization', `Bearer ${ownerToken}`)

    const toggle = await authed(api.patch(`/api/admin/users/${ownerUserId}`)).send({
      classOwnerEnabled: true
    })
    expect(toggle.status).toBe(200)
    expect(toggle.body.data.classOwnerEnabled).toBe(true)

    const created = await ownerAuth(api.post('/api/class/groups')).send({ name: '测试班级' })
    expect(created.status).toBe(201)
    const groupId = String(created.body.data.id)
    const inviteCode = String(created.body.data.inviteCode)
    expect(inviteCode).toBeTruthy()
    expect(created.body.data.capacity).toBe(10)

    const patched = await authed(api.patch(`/api/admin/classes/${groupId}`)).send({
      capacity: 2,
      vipMonthQuota: 1,
      vipYearQuota: 0
    })
    expect(patched.status).toBe(200)
    expect(patched.body.data).toMatchObject({
      capacity: 2,
      vipMonthQuota: 1,
      vipYearQuota: 0,
      memberCount: 0
    })

    const list = await authed(api.get('/api/admin/classes')).query({ q: ownerUsername })
    expect(list.status).toBe(200)
    expect(
      list.body.data.items.some((item: { id: string }) => item.id === groupId)
    ).toBe(true)

    const memberUsername = `cls_member_${stamp}`
    const member = await createUser(memberUsername)
    const memberToken = member.token
    const memberUserId = member.userId
    const memberAuth = (req: request.Test) =>
      req.set('Authorization', `Bearer ${memberToken}`)
    const student = await memberAuth(api.post('/api/auth/students')).send({ name: '班级学生' })
    expect(student.status).toBe(201)

    const ownerJoin = await ownerAuth(api.post('/api/class/join')).send({ inviteCode })
    expect(ownerJoin.status).toBe(400)
    const badInvite = await memberAuth(api.post('/api/class/join')).send({
      inviteCode: 'ZZZZZZ'
    })
    expect(badInvite.status).toBe(400)

    const joined = await memberAuth(api.post('/api/class/join')).send({ inviteCode })
    expect(joined.status).toBe(200)
    const memberId = String(joined.body.data.id)
    expect(joined.body.data.vipActive).toBe(false)

    const again = await memberAuth(api.post('/api/class/join')).send({ inviteCode })
    expect(again.status).toBe(409)

    const status = await memberAuth(api.get('/api/zhidou'))
    expect(status.status).toBe(200)
    expect(status.body.data).toMatchObject({ balance: 272, member: false, canPlay: true })

    const notOwner = await memberAuth(api.post('/api/class/groups')).send({ name: '无权班级' })
    expect(notOwner.status).toBe(403)

    const codeRes = await ownerAuth(api.post(`/api/class/groups/${groupId}/vip-codes`)).send({
      memberId,
      type: 'month'
    })
    expect(codeRes.status).toBe(201)
    const vipCode = String(codeRes.body.data.code)
    expect(vipCode).toBeTruthy()

    const noQuota = await ownerAuth(api.post(`/api/class/groups/${groupId}/vip-codes`)).send({
      memberId,
      type: 'month'
    })
    expect(noQuota.status).toBe(409)

    const other = await createUser(`cls_other_${stamp}`)
    const otherToken = other.token
    const otherAuth = (req: request.Test) => req.set('Authorization', `Bearer ${otherToken}`)
    const forbidden = await otherAuth(api.post('/api/class/vip-codes/redeem')).send({
      code: vipCode
    })
    expect(forbidden.status).toBe(403)

    const redeem = await memberAuth(api.post('/api/class/vip-codes/redeem')).send({
      code: vipCode
    })
    expect(redeem.status).toBe(200)
    const expiresAt = new Date(String(redeem.body.data.vipExpiresAt)).getTime()
    expect(expiresAt).toBeGreaterThan(Date.now() + 29 * 86_400_000)

    const usedAgain = await memberAuth(api.post('/api/class/vip-codes/redeem')).send({
      code: vipCode
    })
    expect(usedAgain.status).toBe(409)

    const ent = await memberAuth(api.get('/api/entitlements'))
    expect(ent.status).toBe(200)
    expect(ent.body.data.permissions['english.books.all']).toMatchObject({ active: true })
    const vipStatus = await memberAuth(api.get('/api/zhidou'))
    expect(vipStatus.body.data).toMatchObject({ member: true, canPlay: true })

    const detail = await ownerAuth(api.get(`/api/class/groups/${groupId}`))
    expect(detail.status).toBe(200)
    expect(detail.body.data.members.length).toBe(1)
    expect(detail.body.data.members[0].vipActive).toBe(true)

    const removeVip = await ownerAuth(api.delete(`/api/class/groups/${groupId}/members/${memberId}`))
    expect(removeVip.status).toBe(409)

    const leave = await memberAuth(api.post('/api/class/leave')).send({ groupId })
    expect(leave.status).toBe(200)
    const me = await memberAuth(api.get('/api/class/me'))
    expect(me.status).toBe(200)
    expect(me.body.data.memberships.length).toBe(0)

    const afterLeaveZhidou = await memberAuth(api.get('/api/zhidou'))
    expect(afterLeaveZhidou.body.data.member).toBe(true)
    const entAfterLeave = await memberAuth(api.get('/api/entitlements'))
    expect(entAfterLeave.body.data.permissions['english.books.all']).toMatchObject({ active: true })

    await prisma.classMember.update({
      where: { id: memberId },
      data: { vipExpiresAt: new Date(Date.now() - 1000) }
    })
    await prisma.user.update({
      where: { id: memberUserId },
      data: { zhidou: 0, zhidouGrantedOn: '' }
    })
    const shrink = await authed(api.patch(`/api/admin/classes/${groupId}`)).send({ capacity: 1 })
    expect(shrink.status).toBe(200)

    const rejoined = await memberAuth(api.post('/api/class/join')).send({ inviteCode })
    expect(rejoined.status).toBe(200)
    const full = await otherAuth(api.post('/api/class/join')).send({ inviteCode })
    expect(full.status).toBe(409)

    const resumed = await memberAuth(api.get('/api/zhidou'))
    expect(resumed.body.data).toMatchObject({ balance: 272, member: false })

    const removeOk = await ownerAuth(api.delete(`/api/class/groups/${groupId}/members/${memberId}`))
    expect(removeOk.status).toBe(200)

    const restore = await authed(api.put('/api/admin/settings')).send({ classDailyZhidou: 200 })
    expect(restore.status).toBe(200)
  })

  it('sells class capacity expansion packages with orders and refund records', async () => {
    const initialSettings = await authed(api.get('/api/admin/settings'))
    expect(initialSettings.status).toBe(200)
    expect(initialSettings.body.data.classDefaultCapacity).toBe(10)
    expect(initialSettings.body.data.classDefaultGroupQuota).toBe(1)
    expect(initialSettings.body.data.classCapacityPrices).toEqual([
      { members: 50, priceCents: 280 },
      { members: 100, priceCents: 980 },
      { members: 200, priceCents: 1980 },
      { members: 500, priceCents: 4980 },
      { members: 1000, priceCents: 8800 }
    ])
    expect(initialSettings.body.data.classVipCodePackages).toEqual({
      month: [
        { quantity: 10, priceCents: 6930 },
        { quantity: 30, priceCents: 17820 },
        { quantity: 50, priceCents: 24750 }
      ],
      year: [
        { quantity: 10, priceCents: 69300 },
        { quantity: 30, priceCents: 178200 },
        { quantity: 50, priceCents: 247500 }
      ]
    })

    const putCapacity = await authed(api.put('/api/admin/settings')).send({
      classDefaultCapacity: 60
    })
    expect(putCapacity.status).toBe(200)
    expect(putCapacity.body.data.classDefaultCapacity).toBe(60)

    const putGroupQuota = await authed(api.put('/api/admin/settings')).send({
      classDefaultGroupQuota: 2
    })
    expect(putGroupQuota.status).toBe(200)
    expect(putGroupQuota.body.data.classDefaultGroupQuota).toBe(2)
    const resetGroupQuota = await authed(api.put('/api/admin/settings')).send({
      classDefaultGroupQuota: 1
    })
    expect(resetGroupQuota.status).toBe(200)
    expect(resetGroupQuota.body.data.classDefaultGroupQuota).toBe(1)

    const putPrice = await authed(api.put('/api/admin/settings')).send({
      classCapacityPrices: [{ members: 100, priceCents: 150 }]
    })
    expect(putPrice.status).toBe(200)

    const badTier = await authed(api.put('/api/admin/settings')).send({
      classCapacityPrices: [{ members: 123, priceCents: 150 }]
    })
    expect(badTier.status).toBe(400)

    const plans = await api.get('/api/billing/plans')
    expect(plans.status).toBe(200)
    expect(
      plans.body.data.some((plan: { code: string }) => plan.code.startsWith('class_capacity_'))
    ).toBe(false)
    expect(
      plans.body.data.some((plan: { code: string }) => plan.code.startsWith('class_vip_code_'))
    ).toBe(false)
    // 普通 VIP 与班级 VIP 分开：普通月卡仍是 9.9 元
    expect(
      plans.body.data.find((plan: { code: string }) => plan.code === 'english_core_month')
    ).toMatchObject({ priceCents: 990 })
    const capacityPlans = await authed(api.get('/api/class/capacity-plans'))
    expect(capacityPlans.status).toBe(200)
    const plan100 = capacityPlans.body.data.find(
      (plan: { code: string }) => plan.code === 'class_capacity_100'
    )
    expect(plan100).toMatchObject({
      kind: 'class_capacity',
      members: 100,
      priceCents: 150
    })

    const stamp = Date.now()
    async function createUser(username: string) {
      const created = await prisma.user.create({
        data: { username, passwordHash: await hashPassword('TestPass123!') }
      })
      const login = await api.post('/api/auth/login').send({
        username,
        password: 'TestPass123!'
      })
      expect(login.status).toBe(200)
      return { userId: created.id, token: String(login.body.accessToken) }
    }
    const owner = await createUser(`cap_owner_${stamp}`)
    const ownerAuth = (req: request.Test) => req.set('Authorization', `Bearer ${owner.token}`)
    const other = await createUser(`cap_other_${stamp}`)
    const otherAuth = (req: request.Test) => req.set('Authorization', `Bearer ${other.token}`)

    const toggle = await authed(api.patch(`/api/admin/users/${owner.userId}`)).send({
      classOwnerEnabled: true
    })
    expect(toggle.status).toBe(200)
    const createdGroup = await ownerAuth(api.post('/api/class/groups')).send({ name: '扩容班' })
    expect(createdGroup.status).toBe(201)
    expect(createdGroup.body.data.capacity).toBe(60)
    const groupId = String(createdGroup.body.data.id)

    // 默认每个群主只能创建 1 个班级；满额后提示，后台可单独给用户提高额度
    const overQuota = await ownerAuth(api.post('/api/class/groups')).send({ name: '超额班级' })
    expect(overQuota.status).toBe(409)
    expect(overQuota.body.error).toBe('创建的班级数量已达上限，请联系官方增加班级额度')
    const ownerAdmin = await authed(api.get(`/api/admin/users/${owner.userId}`))
    expect(ownerAdmin.status).toBe(200)
    expect(ownerAdmin.body.data).toMatchObject({
      classGroupQuota: null,
      classGroupQuotaEffective: 1,
      classGroupDefaultQuota: 1,
      classGroupCount: 1
    })
    const ownerMe = await ownerAuth(api.get('/api/class/me'))
    expect(ownerMe.status).toBe(200)
    expect(ownerMe.body.data).toMatchObject({ groupUsed: 1, groupLimit: 1 })
    const raiseQuota = await authed(api.patch(`/api/admin/users/${owner.userId}`)).send({
      classGroupQuota: 2
    })
    expect(raiseQuota.status).toBe(200)
    expect(raiseQuota.body.data.classGroupQuota).toBe(2)

    const noGroup = await ownerAuth(api.post('/api/billing/orders')).send({
      planCode: 'class_capacity_100'
    })
    expect(noGroup.status).toBe(400)
    expect(noGroup.body.error).toBe('CLASS_GROUP_REQUIRED')

    const foreign = await otherAuth(api.post('/api/billing/orders')).send({
      planCode: 'class_capacity_100',
      groupId
    })
    expect(foreign.status).toBe(403)
    expect(foreign.body.error).toBe('CLASS_GROUP_FORBIDDEN')

    const order = await ownerAuth(api.post('/api/billing/orders')).send({
      planCode: 'class_capacity_100',
      groupId
    })
    expect(order.status).toBe(201)
    expect(order.body.data.amountCents).toBe(150)
    expect(order.body.data.classGroupId).toBe(groupId)
    const orderId = String(order.body.data.id)
    const paid = await ownerAuth(api.post(`/api/billing/orders/${orderId}/pay`)).send({
      provider: 'mock'
    })
    expect(paid.status).toBe(200)
    expect(paid.body.data.status).toBe('paid')

    const afterBuy = await ownerAuth(api.get(`/api/class/groups/${groupId}`))
    expect(afterBuy.status).toBe(200)
    expect(afterBuy.body.data.group.capacity).toBe(160)
    expect(afterBuy.body.data.capacityOrders.length).toBe(1)
    expect(afterBuy.body.data.capacityOrders[0]).toMatchObject({
      id: orderId,
      members: 100,
      amountCents: 150,
      status: 'paid'
    })

    const adminDetail = await authed(api.get(`/api/admin/classes/${groupId}`))
    expect(adminDetail.status).toBe(200)
    expect(adminDetail.body.data.capacityOrders[0].id).toBe(orderId)

    const duplicate = await ownerAuth(api.post('/api/billing/orders')).send({
      planCode: 'class_capacity_100',
      groupId
    })
    expect(duplicate.status).toBe(409)
    expect(duplicate.body.error).toBe('CLASS_CAPACITY_ALREADY_PURCHASED')

    const second = await ownerAuth(api.post('/api/billing/orders')).send({
      planCode: 'class_capacity_200',
      groupId
    })
    expect(second.status).toBe(201)
    expect(second.body.data.amountCents).toBe(1980)
    const secondPaid = await ownerAuth(api.post(`/api/billing/orders/${second.body.data.id}/pay`)).send({
      provider: 'mock'
    })
    expect(secondPaid.status).toBe(200)
    const afterSecond = await ownerAuth(api.get(`/api/class/groups/${groupId}`))
    expect(afterSecond.body.data.group.capacity).toBe(360)
    expect(afterSecond.body.data.purchasedCapacityMembers).toEqual([100, 200])

    const refund = await authed(api.post(`/api/admin/billing/orders/${orderId}/refund`)).send({
      password: 'TestPass123!',
      reason: '测试退款'
    })
    expect(refund.status).toBe(200)
    const afterRefund = await ownerAuth(api.get(`/api/class/groups/${groupId}`))
    expect(afterRefund.status).toBe(200)
    expect(afterRefund.body.data.group.capacity).toBe(260)
    expect(afterRefund.body.data.purchasedCapacityMembers).toEqual([200])

    const vipPackages = await authed(api.put('/api/admin/settings')).send({
      classVipCodePackages: {
        month: [
          { quantity: 5, priceCents: 4500 },
          { quantity: 10, priceCents: 8800 }
        ],
        year: [{ quantity: 5, priceCents: 45000 }]
      }
    })
    expect(vipPackages.status).toBe(200)
    expect(vipPackages.body.data.classVipCodePackages).toEqual({
      month: [
        { quantity: 5, priceCents: 4500 },
        { quantity: 10, priceCents: 8800 }
      ],
      year: [{ quantity: 5, priceCents: 45000 }]
    })
    const badSingle = await authed(api.put('/api/admin/settings')).send({
      classVipCodePackages: {
        month: [{ quantity: 1, priceCents: 990 }],
        year: [{ quantity: 5, priceCents: 45000 }]
      }
    })
    expect(badSingle.status).toBe(400)

    const vipPlans = await authed(api.get('/api/class/vip-code-plans'))
    expect(vipPlans.status).toBe(200)
    expect(
      vipPlans.body.data.find((plan: { code: string }) => plan.code === 'class_vip_code_month_10')
    ).toMatchObject({ type: 'month', quantity: 10, priceCents: 8800, originalPriceCents: 9900, days: 30 })
    expect(
      vipPlans.body.data.some((plan: { code: string }) => plan.code === 'class_vip_code_month')
    ).toBe(false)

    // 不支持逐个购买：不存在 1 人团购包
    const singleOrder = await ownerAuth(api.post('/api/billing/orders')).send({
      planCode: 'class_vip_code_month_1',
      groupId
    })
    expect(singleOrder.status).toBe(400)
    expect(singleOrder.body.error).toBe('PLAN_NOT_FOUND')

    const badQty = await ownerAuth(api.post('/api/billing/orders')).send({
      planCode: 'class_vip_code_month_5',
      groupId,
      quantity: 10
    })
    expect(badQty.status).toBe(400)
    expect(badQty.body.error).toBe('INVALID_QUANTITY')
    const vipNoGroup = await ownerAuth(api.post('/api/billing/orders')).send({
      planCode: 'class_vip_code_month_5'
    })
    expect(vipNoGroup.status).toBe(400)
    expect(vipNoGroup.body.error).toBe('CLASS_GROUP_REQUIRED')

    const vipOrder = await ownerAuth(api.post('/api/billing/orders')).send({
      planCode: 'class_vip_code_month_5',
      groupId
    })
    expect(vipOrder.status).toBe(201)
    expect(vipOrder.body.data.amountCents).toBe(4500)
    expect(vipOrder.body.data.classVipQuantity).toBe(5)
    const vipOrderId = String(vipOrder.body.data.id)
    const vipPaid = await ownerAuth(api.post(`/api/billing/orders/${vipOrderId}/pay`)).send({
      provider: 'mock'
    })
    expect(vipPaid.status).toBe(200)
    const afterVipBuy = await ownerAuth(api.get(`/api/class/groups/${groupId}`))
    expect(afterVipBuy.body.data.group.vipMonthQuota).toBe(5)
    expect(afterVipBuy.body.data.group.vipYearQuota).toBe(0)
    expect(afterVipBuy.body.data.vipCodeOrders[0]).toMatchObject({
      id: vipOrderId,
      type: 'month',
      quantity: 5,
      amountCents: 4500,
      status: 'paid'
    })
    const adminVipDetail = await authed(api.get(`/api/admin/classes/${groupId}`))
    expect(adminVipDetail.body.data.vipCodeOrders[0].id).toBe(vipOrderId)

    const vipRefund = await authed(api.post(`/api/admin/billing/orders/${vipOrderId}/refund`)).send({
      password: 'TestPass123!',
      reason: '测试退款'
    })
    expect(vipRefund.status).toBe(200)
    const afterVipRefund = await ownerAuth(api.get(`/api/class/groups/${groupId}`))
    expect(afterVipRefund.body.data.group.vipMonthQuota).toBe(0)

    // 班级扩容码：后台生成（绑定班级，只能选扩容档位），群主兑换扩容
    const badCapacityCode = await authed(api.post('/api/admin/class-capacity-codes')).send({
      groupId,
      members: 123
    })
    expect(badCapacityCode.status).toBe(400)
    expect(badCapacityCode.body.error).toContain('50/100/200/500/1000')

    const createdCapacityCode = await authed(api.post('/api/admin/class-capacity-codes')).send({
      groupId,
      members: 100
    })
    expect(createdCapacityCode.status).toBe(201)
    const capacityCode = String(createdCapacityCode.body.data.code)
    expect(capacityCode).toHaveLength(10)

    const adminCapacityCodes = await authed(api.get('/api/admin/class-capacity-codes'))
    expect(adminCapacityCodes.status).toBe(200)
    expect(adminCapacityCodes.body.data.items[0]).toMatchObject({
      code: capacityCode,
      groupId,
      members: 100,
      status: 'unused'
    })

    const otherRedeem = await otherAuth(api.post('/api/class/capacity-codes/redeem')).send({
      groupId,
      code: capacityCode
    })
    expect(otherRedeem.status).toBe(403)
    const secondGroup = await ownerAuth(api.post('/api/class/groups')).send({ name: '扩容二班' })
    expect(secondGroup.status).toBe(201)
    const wrongGroupRedeem = await ownerAuth(api.post('/api/class/capacity-codes/redeem')).send({
      groupId: secondGroup.body.data.id,
      code: capacityCode
    })
    expect(wrongGroupRedeem.status).toBe(400)
    expect(wrongGroupRedeem.body.error).toBe('该扩容码不属于当前班级')

    const redeemCapacity = await ownerAuth(api.post('/api/class/capacity-codes/redeem')).send({
      groupId,
      code: capacityCode
    })
    expect(redeemCapacity.status).toBe(200)
    expect(redeemCapacity.body.data.members).toBe(100)
    const afterCapacityCode = await ownerAuth(api.get(`/api/class/groups/${groupId}`))
    expect(afterCapacityCode.body.data.group.capacity).toBe(360)
    expect(afterCapacityCode.body.data.capacityCodes[0]).toMatchObject({
      code: capacityCode,
      members: 100,
      status: 'redeemed'
    })
    const adminCapacityDetail = await authed(api.get(`/api/admin/classes/${groupId}`))
    expect(adminCapacityDetail.body.data.capacityCodes[0].code).toBe(capacityCode)

    const reuseCapacity = await ownerAuth(api.post('/api/class/capacity-codes/redeem')).send({
      groupId,
      code: capacityCode
    })
    expect(reuseCapacity.status).toBe(409)
    expect(reuseCapacity.body.error).toBe('扩容码已使用')

    const restore = await authed(api.put('/api/admin/settings')).send({
      classDefaultCapacity: 10,
      classDefaultGroupQuota: 1,
      classCapacityPrices: [
        { members: 50, priceCents: 280 },
        { members: 100, priceCents: 980 },
        { members: 200, priceCents: 1980 },
        { members: 500, priceCents: 4980 },
        { members: 1000, priceCents: 8800 }
      ],
      classVipCodePackages: {
        month: [
          { quantity: 10, priceCents: 6930 },
          { quantity: 30, priceCents: 17820 },
          { quantity: 50, priceCents: 24750 }
        ],
        year: [
          { quantity: 10, priceCents: 69300 },
          { quantity: 30, priceCents: 178200 },
          { quantity: 50, priceCents: 247500 }
        ]
      }
    })
    expect(restore.status).toBe(200)
  })

  it('lists and updates plans through the admin API', async () => {
    const before = await authed(api.get('/api/admin/plans'))
    expect(before.status).toBe(200)
    expect(Array.isArray(before.body.data)).toBe(true)

    const patched = await authed(api.patch('/api/admin/plans/chinese_core_month')).send({
      active: true,
      priceCents: 1_990
    })
    expect(patched.status).toBe(200)

    const publicPlans = await api.get('/api/billing/plans')
    expect(
      publicPlans.body.data.some(
        (plan: { code: string }) => plan.code === 'chinese_core_month'
      )
    ).toBe(true)

    await authed(api.patch('/api/admin/plans/chinese_core_month')).send({ active: false })
  })

  it('exports and deletes an account', async () => {
    const username = `delete_${Date.now()}`
    const registered = await registerAccount(username)
    expect(registered.status).toBe(201)
    const token = registered.body.accessToken as string

    const exported = await api
      .get('/api/auth/account/export')
      .set('Authorization', `Bearer ${token}`)
    expect(exported.status).toBe(200)
    expect(exported.body.data.user.username).toBe(username)

    const deleted = await api
      .post('/api/auth/account/delete')
      .set('Authorization', `Bearer ${token}`)
      .send({ password: 'TestPass123!' })
    expect(deleted.status).toBe(200)

    const afterDelete = await api
      .get('/api/auth/profile')
      .set('Authorization', `Bearer ${token}`)
    expect(afterDelete.status).toBe(401)
  })

  it('creates and pays a mock membership order', async () => {
    const plans = await api.get('/api/billing/plans')
    expect(plans.status).toBe(200)
    const planCode = plans.body.data[0]?.code
    expect(planCode).toBeTruthy()

    const created = await authed(api.post('/api/billing/orders')).send({ planCode })
    expect(created.status).toBe(201)
    const orderId = created.body.data.id as string
    expect(created.body.data.status).toBe('pending')

    const paid = await authed(api.post(`/api/billing/orders/${orderId}/pay`)).send({
      provider: 'mock'
    })
    expect(paid.status).toBe(200)
    expect(paid.body.data.status).toBe('paid')

    const profile = await authed(api.get('/api/auth/profile'))
    expect(profile.body.data.plan).toBe('premium')

    const subscription = await prisma.subscription.findFirst({
      where: { accountId: accountUserId, planCode }
    })
    expect(subscription).toBeTruthy()
    const booksGrant = await prisma.entitlementGrant.findFirst({
      where: {
        accountId: accountUserId,
        permissionKey: 'english.books.all',
        sourceType: 'subscription'
      }
    })
    expect(booksGrant).toBeTruthy()
  })

  it('refunds a paid order through the admin API and revokes its entitlements', async () => {
    const plans = await api.get('/api/billing/plans')
    const planCode = plans.body.data.find(
      (plan: { code: string }) => plan.code === 'english_core_month'
    )?.code
    expect(planCode).toBeTruthy()

    const created = await authed(api.post('/api/billing/orders')).send({ planCode })
    expect(created.status).toBe(201)
    const orderId = created.body.data.id as string

    const paid = await authed(api.post(`/api/billing/orders/${orderId}/pay`)).send({})
    expect(paid.status).toBe(200)

    const wrongPassword = await authed(
      api.post(`/api/admin/billing/orders/${orderId}/refund`)
    ).send({ password: 'wrong-password', reason: '密码错误不应退款' })
    expect(wrongPassword.status).toBe(400)
    expect(wrongPassword.body.code).toBe('INVALID_ADMIN_PASSWORD')

    const refunded = await authed(
      api.post(`/api/admin/billing/orders/${orderId}/refund`)
    ).send({ password: 'TestPass123!', reason: '集成测试退款' })
    expect(refunded.status).toBe(200)
    expect(refunded.body.data.status).toBe('succeeded')
    expect(refunded.body.data.amountCents).toBe(paid.body.data.amountCents)

    const order = await prisma.paymentOrder.findUnique({ where: { id: orderId } })
    expect(order?.refundedCents).toBe(order?.amountCents)

    const subscription = await prisma.subscription.findFirst({
      where: { orderId, accountId: accountUserId }
    })
    expect(subscription?.status).toBe('canceled')
    const grants = await prisma.entitlementGrant.count({
      where: { accountId: accountUserId, sourceId: subscription?.id || '' }
    })
    expect(grants).toBe(0)
  })

  it('adds AI credits when purchasing a credit pack', async () => {
    // 走管理端接口激活，顺带验证套餐列表缓存失效
    const activated = await authed(api.patch('/api/admin/plans/ai_voice_pack_small')).send({
      active: true
    })
    expect(activated.status).toBe(200)
    const plans = await api.get('/api/billing/plans')
    const pack = plans.body.data.find(
      (plan: { code: string }) => plan.code === 'ai_voice_pack_small'
    )
    expect(pack).toBeTruthy()
    const beforeWallet = await prisma.creditWallet.findUnique({
      where: { accountId: accountUserId }
    })

    const created = await authed(api.post('/api/billing/orders')).send({
      planCode: pack.code
    })
    expect(created.status).toBe(201)
    const paid = await authed(
      api.post(`/api/billing/orders/${created.body.data.id}/pay`)
    ).send({})
    expect(paid.status).toBe(200)

    const wallet = await prisma.creditWallet.findUnique({
      where: { accountId: accountUserId }
    })
    expect(wallet?.balance).toBe((beforeWallet?.balance || 0) + 60)
    const ledger = await prisma.creditLedger.findFirst({
      where: { accountId: accountUserId, reason: 'grant', delta: 60 }
    })
    expect(ledger).toBeTruthy()

    await prisma.membershipPlan.update({
      where: { code: 'ai_voice_pack_small' },
      data: { active: false }
    })
  })

  it('grants AI credits through the admin API', async () => {
    const beforeWallet = await prisma.creditWallet.findUnique({
      where: { accountId: accountUserId }
    })
    const result = await authed(api.post('/api/admin/credits/grant')).send({
      accountId: accountUserId,
      amount: 25,
      reason: 'integration test'
    })

    expect(result.status).toBe(200)
    expect(result.body.data.balance).toBe((beforeWallet?.balance || 0) + 25)
  })

  it('registers and removes a push token', async () => {
    const token = `push_${Date.now()}`
    const registered = await authed(api.post('/api/push/register')).send({
      token,
      platform: 'app',
      provider: 'apns'
    })
    expect(registered.status).toBe(201)

    const removed = await authed(api.delete('/api/push/register')).send({ token })
    expect(removed.status).toBe(200)
    expect(removed.body.data.removed).toBe(true)
  })

  it('changes password, revokes old tokens and requires new credentials', async () => {
    const username = `pwd_${Date.now()}_${Math.floor(Math.random() * 10_000)}`
    const oldPassword = 'OldPass123!'
    const newPassword = 'NewPass456!'
    await prisma.user.create({
      data: { username, passwordHash: await hashPassword(oldPassword) }
    })

    const login = await api.post('/api/auth/login').send({ username, password: oldPassword })
    expect(login.status).toBe(200)
    const token = login.body.accessToken as string

    const wrongCurrent = await api
      .post('/api/auth/password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 'WrongPass', newPassword })
    expect(wrongCurrent.status).toBe(400)

    const tooShort = await api
      .post('/api/auth/password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: oldPassword, newPassword: 'short' })
    expect(tooShort.status).toBe(400)

    const changed = await api
      .post('/api/auth/password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: oldPassword, newPassword })
    expect(changed.status).toBe(200)
    expect(changed.body).toMatchObject({ success: true, data: { reloginRequired: true } })

    const oldTokenProfile = await api
      .get('/api/auth/profile')
      .set('Authorization', `Bearer ${token}`)
    expect(oldTokenProfile.status).toBe(401)

    const oldLogin = await api.post('/api/auth/login').send({ username, password: oldPassword })
    expect(oldLogin.status).toBe(400)
    const newLogin = await api.post('/api/auth/login').send({ username, password: newPassword })
    expect(newLogin.status).toBe(200)
  })

  it('serves admin console dashboards, finance, content and exports', async () => {
    await prisma.user.update({
      where: { id: accountUserId },
      data: { isAdmin: true, adminRole: 'super_admin' }
    })
    const me = await authed(api.get('/api/admin/me'))
    expect(me.status).toBe(200)
    expect(me.body.data).toMatchObject({ adminRole: 'super_admin', isSuperAdmin: true })

    const dashboard = await authed(api.get('/api/admin/dashboard')).query({ days: 7 })
    expect(dashboard.status).toBe(200)
    expect(dashboard.body.data.summary.users.total).toBeGreaterThan(0)
    expect(dashboard.body.data.trend).toHaveLength(7)
    expect(Array.isArray(dashboard.body.data.planRanking)).toBe(true)

    const finance = await authed(api.get('/api/admin/finance/reconciliation'))
    expect(finance.status).toBe(200)
    expect(finance.body.data.range.from <= finance.body.data.range.to).toBe(true)
    expect(Array.isArray(finance.body.data.anomalies)).toBe(true)
    expect(Array.isArray(finance.body.data.daily)).toBe(true)

    const bill = await authed(api.post('/api/admin/finance/wechat-bill/verify')).send({
      filename: 'test.csv',
      content: '商户订单号,微信订单号,交易状态,订单金额\nNOT_FOUND_ORDER,4200000,SUCCESS,1.00'
    })
    expect(bill.status).toBe(200)
    expect(bill.body.data).toMatchObject({ kind: 'transactions', total: 1, notFound: 1 })

    const overview = await authed(api.get('/api/admin/content/overview'))
    expect(overview.status).toBe(200)
    expect(typeof overview.body.data.books.total).toBe('number')
    expect(typeof overview.body.data.chinese.published).toBe('number')
    expect(Array.isArray(overview.body.data.audio.profiles)).toBe(true)

    const books = await authed(api.get('/api/admin/content/books'))
    expect(books.status).toBe(200)
    expect(Array.isArray(books.body.data.items)).toBe(true)

    const permissions = await authed(api.get('/api/admin/operations/permissions'))
    expect(permissions.status).toBe(200)
    expect(permissions.body.data.some((item: { key: string }) => item.key === 'english.books.all')).toBe(true)

    const subscriptions = await authed(api.get('/api/admin/operations/subscriptions')).query({
      status: 'all'
    })
    expect(subscriptions.status).toBe(200)
    expect(Array.isArray(subscriptions.body.data.items)).toBe(true)

    const orders = await authed(api.get('/api/admin/orders')).query({ sort: 'recent_paid' })
    expect(orders.status).toBe(200)
    expect(Array.isArray(orders.body.data.items)).toBe(true)

    const exportOrders = await authed(api.get('/api/admin/exports/orders')).query({ sort: 'recent_created' })
    expect(exportOrders.status).toBe(200)
    expect(exportOrders.headers['content-type']).toContain('text/csv')
    expect(exportOrders.headers['content-disposition']).toContain('attachment')
    expect(exportOrders.text).toContain('订单号')

    const exportUsers = await authed(api.get('/api/admin/exports/users'))
    expect(exportUsers.status).toBe(200)
    expect(exportUsers.text).toContain('用户ID')

    const exportRevenue = await authed(api.get('/api/admin/exports/revenue')).query({ days: 7 })
    expect(exportRevenue.status).toBe(200)
    expect(exportRevenue.text).toContain('净收入')

    const alertTest = await authed(api.post('/api/admin/alerts/test'))
    expect(alertTest.status).toBe(200)
    expect(typeof alertTest.body.data.sent).toBe('boolean')

    const audit = await authed(api.get('/api/admin/audit')).query({ limit: 100 })
    expect(audit.status).toBe(200)
    expect(
      audit.body.data.items.some((item: { action: string }) => item.action === 'export.orders')
    ).toBe(true)

    // 站点公告与功能开关：公开接口可读，关闭 chat 后 /api/chat 返回 FEATURE_DISABLED
    const putSettings = await authed(api.put('/api/admin/settings')).send({
      announcement: '集成测试公告',
      featureFlags: { chat: false }
    })
    expect(putSettings.status).toBe(200)
    expect(putSettings.body.data.announcement).toBe('集成测试公告')
    expect(putSettings.body.data.featureFlags.chat).toBe(false)

    const site = await api.get('/api/public/site')
    expect(site.status).toBe(200)
    expect(site.body.data.announcement).toBe('集成测试公告')
    expect(site.body.data.featureFlags.chat).toBe(false)

    const disabledChat = await authed(api.post('/api/chat/send')).send({ message: '你好' })
    expect(disabledChat.status).toBe(403)
    expect(disabledChat.body.code).toBe('FEATURE_DISABLED')

    const restoreSettings = await authed(api.put('/api/admin/settings')).send({
      announcement: '',
      featureFlags: { chat: true, speech: true, wechat_login: true, wechat_pay: true }
    })
    expect(restoreSettings.status).toBe(200)
    expect(restoreSettings.body.data.featureFlags.chat).toBe(true)
  })

  it('enforces admin roles across console endpoints', async () => {
    const stamp = Date.now()
    async function createAdmin(username: string, adminRole: string) {
      const user = await prisma.user.create({
        data: {
          username,
          passwordHash: await hashPassword('TestPass123!'),
          isAdmin: true,
          adminRole
        }
      })
      const login = await api.post('/api/auth/login').send({
        username,
        password: 'TestPass123!'
      })
      expect(login.status).toBe(200)
      const token = String(login.body.accessToken)
      return { user, auth: (req: request.Test) => req.set('Authorization', `Bearer ${token}`) }
    }

    const normal = await prisma.user.create({
      data: { username: `role_target_${stamp}`, passwordHash: await hashPassword('TestPass123!') }
    })

    const ops = await createAdmin(`role_ops_${stamp}`, 'ops')
    const opsMe = await ops.auth(api.get('/api/admin/me'))
    expect(opsMe.status).toBe(200)
    expect(opsMe.body.data).toMatchObject({ adminRole: 'ops', isSuperAdmin: false })

    const opsPatch = await ops.auth(api.patch(`/api/admin/users/${normal.id}`)).send({
      displayName: '运营修改'
    })
    expect(opsPatch.status).toBe(200)
    expect(opsPatch.body.data.displayName).toBe('运营修改')

    const opsRefund = await ops
      .auth(api.post('/api/admin/billing/orders/00000000-0000-0000-0000-000000000000/refund'))
      .send({ password: 'TestPass123!' })
    expect(opsRefund.status).toBe(403)
    expect(opsRefund.body.code).toBe('ADMIN_ROLE_FORBIDDEN')

    const opsMerge = await ops.auth(api.post('/api/admin/users/merge')).send({
      sourceUserId: normal.id,
      targetUserId: ops.user.id,
      password: 'TestPass123!'
    })
    expect(opsMerge.status).toBe(403)
    expect(opsMerge.body.code).toBe('ADMIN_ROLE_FORBIDDEN')

    const opsRoleChange = await ops.auth(api.patch(`/api/admin/users/${normal.id}`)).send({
      adminRole: 'finance'
    })
    expect(opsRoleChange.status).toBe(403)
    expect(opsRoleChange.body.code).toBe('ADMIN_ROLE_FORBIDDEN')

    const opsExport = await ops.auth(api.get('/api/admin/exports/orders'))
    expect(opsExport.status).toBe(403)

    const support = await createAdmin(`role_support_${stamp}`, 'support')
    const supportRead = await support.auth(api.get('/api/admin/dashboard'))
    expect(supportRead.status).toBe(200)
    const supportPatchUser = await support.auth(api.patch(`/api/admin/users/${normal.id}`)).send({
      displayName: '客服修改'
    })
    expect(supportPatchUser.status).toBe(403)
    expect(supportPatchUser.body.code).toBe('ADMIN_ROLE_FORBIDDEN')

    const finance = await createAdmin(`role_finance_${stamp}`, 'finance')
    const financeExport = await finance.auth(api.get('/api/admin/exports/users'))
    expect(financeExport.status).toBe(200)
    const financeVerify = await finance
      .auth(api.post('/api/admin/finance/wechat-bill/verify'))
      .send({ content: '商户订单号,交易状态,订单金额\nNOPE,SUCCESS,1.00' })
    expect(financeVerify.status).toBe(200)
    const financeSettings = await finance.auth(api.put('/api/admin/settings')).send({
      announcement: '不应成功'
    })
    expect(financeSettings.status).toBe(403)

    // 超级管理员不能修改自己的角色或禁用自己
    const selfRole = await authed(api.patch(`/api/admin/users/${accountUserId}`)).send({
      adminRole: 'support'
    })
    expect(selfRole.status).toBe(400)
    expect(selfRole.body.code).toBe('CANNOT_CHANGE_OWN_ROLE')
    const selfDisable = await authed(api.patch(`/api/admin/users/${accountUserId}`)).send({
      disabled: true
    })
    expect(selfDisable.status).toBe(400)
    expect(selfDisable.body.code).toBe('CANNOT_DISABLE_SELF')
  })

  it('exposes bot control and status endpoints with token and role gating', async () => {
    const stamp = Date.now()
    async function createAdmin(username: string, adminRole: string) {
      const user = await prisma.user.create({
        data: {
          username,
          passwordHash: await hashPassword('TestPass123!'),
          isAdmin: true,
          adminRole
        }
      })
      const login = await api.post('/api/auth/login').send({
        username,
        password: 'TestPass123!'
      })
      expect(login.status).toBe(200)
      const token = String(login.body.accessToken)
      return { user, auth: (req: request.Test) => req.set('Authorization', `Bearer ${token}`) }
    }

    const previousToken = process.env.BOT_CONTROL_TOKEN
    try {
      // 未配置 BOT_CONTROL_TOKEN：控制通道关闭
      delete process.env.BOT_CONTROL_TOKEN
      const disabled = await api.get('/api/bot/control')
      expect(disabled.status).toBe(503)
      expect(disabled.body.code).toBe('BOT_CONTROL_DISABLED')

      process.env.BOT_CONTROL_TOKEN = `it-bot-token-${stamp}`
      const botToken = process.env.BOT_CONTROL_TOKEN

      // 机器人通道鉴权：缺/错 token 401
      const noToken = await api.get('/api/bot/control')
      expect(noToken.status).toBe(401)
      expect(noToken.body.code).toBe('BOT_TOKEN_INVALID')
      const wrongToken = await api.get('/api/bot/control').set('X-Bot-Token', 'wrong-token')
      expect(wrongToken.status).toBe(401)

      const initial = await api.get('/api/bot/control').set('X-Bot-Token', botToken)
      expect(initial.status).toBe(200)
      expect(initial.body.data).toEqual({
        paused: false,
        concurrency: null,
        plan: null,
        pausedAccounts: []
      })

      // 机器人上报心跳 → 管理端能看到在线与快照
      const status = {
        at: new Date().toISOString(),
        dateKey: '2026-12-29',
        tz: 'Asia/Shanghai',
        paused: false,
        concurrency: 16,
        total: 2,
        running: 1,
        done: 1,
        pending: 0,
        memory: { '9': 1, '8': 1, '6': 0 },
        config: {
          concurrency: 16,
          pollMs: 15000,
          minMinutes: 30,
          maxMinutes: 60,
          capMinutes: 120,
          longRatio: 0.2,
          startHour: 6,
          endHour: 22
        },
        accounts: [
          {
            u: 'bot001',
            group: 'pep',
            memory: 8,
            book: 'pep-g1a-2024',
            status: 'done',
            spentMin: 12,
            targetMin: 12,
            startMin: 400
          }
        ]
      }
      const posted = await api.post('/api/bot/status').set('X-Bot-Token', botToken).send(status)
      expect(posted.status).toBe(200)
      const badStatus = await api
        .post('/api/bot/status')
        .set('X-Bot-Token', botToken)
        .send({ ...status, at: 'not-a-time' })
      expect(badStatus.status).toBe(400)
      expect(badStatus.body.code).toBe('INVALID_REQUEST')

      const ops = await createAdmin(`bot_ops_${stamp}`, 'ops')
      const support = await createAdmin(`bot_support_${stamp}`, 'support')

      const read = await ops.auth(api.get('/api/admin/bot'))
      expect(read.status).toBe(200)
      expect(read.body.data.online).toBe(true)
      expect(read.body.data.control).toEqual({
        paused: false,
        concurrency: null,
        plan: null,
        pausedAccounts: []
      })
      expect(read.body.data.status).toMatchObject({ dateKey: '2026-12-29', done: 1, total: 2 })
      expect(read.body.data.status.accounts[0].u).toBe('bot001')

      const supportRead = await support.auth(api.get('/api/admin/bot'))
      expect(supportRead.status).toBe(200)

      // 非 ops 角色不能修改
      const supportPut = await support.auth(api.put('/api/admin/bot/control')).send({ paused: true })
      expect(supportPut.status).toBe(403)
      expect(supportPut.body.code).toBe('ADMIN_ROLE_FORBIDDEN')

      // ops 修改：暂停 + 并发 + 时长计划 + 单号名单
      const put = await ops.auth(api.put('/api/admin/bot/control')).send({
        paused: true,
        concurrency: 24,
        plan: { minMinutes: 20, maxMinutes: 40, capMinutes: 90, longRatio: 0.3 },
        pausedAccounts: ['bot002']
      })
      expect(put.status).toBe(200)
      expect(put.body.data).toEqual({
        paused: true,
        concurrency: 24,
        plan: { minMinutes: 20, maxMinutes: 40, capMinutes: 90, longRatio: 0.3 },
        pausedAccounts: ['bot002']
      })

      // 机器人轮询拿到最新控制
      const botSees = await api.get('/api/bot/control').set('X-Bot-Token', botToken)
      expect(botSees.status).toBe(200)
      expect(botSees.body.data).toEqual(put.body.data)

      // 只改一个字段不影响其他；显式 null 清空并发
      const clearConcurrency = await ops.auth(api.put('/api/admin/bot/control')).send({
        concurrency: null
      })
      expect(clearConcurrency.status).toBe(200)
      expect(clearConcurrency.body.data).toMatchObject({
        paused: true,
        concurrency: null,
        pausedAccounts: ['bot002']
      })

      const badPlan = await ops.auth(api.put('/api/admin/bot/control')).send({
        plan: { minMinutes: 70, maxMinutes: 60, capMinutes: 120, longRatio: 0.2 }
      })
      expect(badPlan.status).toBe(400)
      expect(badPlan.body.code).toBe('INVALID_REQUEST')
      const emptyPut = await ops.auth(api.put('/api/admin/bot/control')).send({})
      expect(emptyPut.status).toBe(400)

      // 恢复默认
      const reset = await ops.auth(api.put('/api/admin/bot/control')).send({
        paused: false,
        concurrency: null,
        plan: null,
        pausedAccounts: []
      })
      expect(reset.status).toBe(200)
      expect(reset.body.data).toEqual({
        paused: false,
        concurrency: null,
        plan: null,
        pausedAccounts: []
      })
    } finally {
      if (previousToken === undefined) delete process.env.BOT_CONTROL_TOKEN
      else process.env.BOT_CONTROL_TOKEN = previousToken
    }
  })

  it('supports user risk controls, feedback tickets and account merge', async () => {
    const stamp = Date.now()
    const username = `risk_user_${stamp}`
    const phone = `139${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
    const riskUser = await prisma.user.create({
      data: { username, passwordHash: await hashPassword('TestPass123!') }
    })
    const login = await api.post('/api/auth/login').send({
      username,
      password: 'TestPass123!'
    })
    expect(login.status).toBe(200)
    const userToken = String(login.body.accessToken)
    const userAuth = (req: request.Test) => req.set('Authorization', `Bearer ${userToken}`)

    // 手机号/备注/标签/管理员角色
    const phonePatch = await authed(api.patch(`/api/admin/users/${riskUser.id}`)).send({ phone })
    expect(phonePatch.status).toBe(200)
    expect(phonePatch.body.data.phone).toBe(phone)
    const metaPatch = await authed(api.patch(`/api/admin/users/${riskUser.id}`)).send({
      adminNote: '重点跟进',
      tags: '家长,重点',
      adminRole: 'support'
    })
    expect(metaPatch.status).toBe(200)
    expect(metaPatch.body.data).toMatchObject({
      adminNote: '重点跟进',
      tags: '家长,重点',
      isAdmin: true,
      adminRole: 'support'
    })
    const clearRole = await authed(api.patch(`/api/admin/users/${riskUser.id}`)).send({
      adminRole: null
    })
    expect(clearRole.status).toBe(200)
    expect(clearRole.body.data.isAdmin).toBe(false)

    // 完整登录设备记录
    const sessions = await authed(api.get(`/api/admin/users/${riskUser.id}/sessions`))
    expect(sessions.status).toBe(200)
    expect(sessions.body.data.total).toBeGreaterThanOrEqual(1)
    expect(sessions.body.data.items.length).toBeGreaterThanOrEqual(1)

    // 强制下线
    const forceLogout = await authed(api.post(`/api/admin/users/${riskUser.id}/logout-all`))
    expect(forceLogout.status).toBe(200)
    const afterForceLogout = await userAuth(api.get('/api/auth/profile'))
    expect(afterForceLogout.status).toBe(401)

    // 禁用后无法登录，解禁后恢复
    const relogin = await api.post('/api/auth/login').send({
      username,
      password: 'TestPass123!'
    })
    expect(relogin.status).toBe(200)
    const reloginToken = String(relogin.body.accessToken)
    const disabled = await authed(api.patch(`/api/admin/users/${riskUser.id}`)).send({
      disabled: true,
      disabledReason: '测试禁用'
    })
    expect(disabled.status).toBe(200)
    expect(disabled.body.data.disabledAt).toBeTruthy()
    const blockedLogin = await api.post('/api/auth/login').send({
      username,
      password: 'TestPass123!'
    })
    expect(blockedLogin.status).toBe(400)
    expect(String(blockedLogin.body.error)).toContain('禁用')
    const revokedAfterDisable = await api
      .get('/api/auth/profile')
      .set('Authorization', `Bearer ${reloginToken}`)
    expect(revokedAfterDisable.status).toBe(401)
    const enabled = await authed(api.patch(`/api/admin/users/${riskUser.id}`)).send({
      disabled: false
    })
    expect(enabled.status).toBe(200)
    const loginAgain = await api.post('/api/auth/login').send({
      username,
      password: 'TestPass123!'
    })
    expect(loginAgain.status).toBe(200)
    const riskToken = String(loginAgain.body.accessToken)

    // 用户反馈 + 后台处理
    const feedback = await api
      .post('/api/feedback')
      .set('Authorization', `Bearer ${riskToken}`)
      .send({ category: 'bug', content: '练习页面偶尔白屏', contact: '13900000000' })
    expect(feedback.status).toBe(201)
    const feedbackId = String(feedback.body.data.id)
    const mine = await api.get('/api/feedback/mine').set('Authorization', `Bearer ${riskToken}`)
    expect(mine.status).toBe(200)
    expect(mine.body.data.some((item: { id: string }) => item.id === feedbackId)).toBe(true)
    const adminList = await authed(api.get('/api/admin/feedback')).query({ status: 'open' })
    expect(adminList.status).toBe(200)
    expect(
      adminList.body.data.items.some((item: { id: string }) => item.id === feedbackId)
    ).toBe(true)
    const patchedFeedback = await authed(api.patch(`/api/admin/feedback/${feedbackId}`)).send({
      status: 'resolved',
      adminNote: '已修复'
    })
    expect(patchedFeedback.status).toBe(200)
    expect(patchedFeedback.body.data).toMatchObject({ status: 'resolved', adminNote: '已修复' })
    expect(patchedFeedback.body.data.resolvedAt).toBeTruthy()

    // 合并重复账号：需要管理员密码，迁移学习者/手机号并停用来源账号
    const source = await prisma.user.create({
      data: { username: `merge_src_${stamp}`, passwordHash: await hashPassword('TestPass123!') }
    })
    const sourceLogin = await api.post('/api/auth/login').send({
      username: source.username,
      password: 'TestPass123!'
    })
    expect(sourceLogin.status).toBe(200)
    const sourceToken = String(sourceLogin.body.accessToken)
    const learner = await api
      .post('/api/auth/students')
      .set('Authorization', `Bearer ${sourceToken}`)
      .send({ name: '合并学习者' })
    expect(learner.status).toBe(201)
    const sourceWithPhone = await authed(api.patch(`/api/admin/users/${source.id}`)).send({
      phone: `137${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
    })
    expect(sourceWithPhone.status).toBe(200)
    const movedPhone = String(sourceWithPhone.body.data.phone)
    const target = await prisma.user.create({
      data: { username: `merge_dst_${stamp}`, passwordHash: await hashPassword('TestPass123!') }
    })

    const sameMerge = await authed(api.post('/api/admin/users/merge')).send({
      sourceUserId: source.id,
      targetUserId: source.id,
      password: 'TestPass123!'
    })
    expect(sameMerge.status).toBe(400)
    expect(sameMerge.body.code).toBe('MERGE_SAME_USER')

    const wrongPassword = await authed(api.post('/api/admin/users/merge')).send({
      sourceUserId: source.id,
      targetUserId: target.id,
      password: 'WrongPass!'
    })
    expect(wrongPassword.status).toBe(400)
    expect(wrongPassword.body.code).toBe('INVALID_ADMIN_PASSWORD')

    const merged = await authed(api.post('/api/admin/users/merge')).send({
      sourceUserId: source.id,
      targetUserId: target.id,
      password: 'TestPass123!'
    })
    expect(merged.status).toBe(200)
    expect(merged.body.data.moved.learners).toBeGreaterThanOrEqual(1)
    expect(merged.body.data.moved.identifiers).toBeGreaterThanOrEqual(1)

    const sourceAfter = await prisma.user.findUnique({ where: { id: source.id } })
    expect(sourceAfter?.mergedIntoId).toBe(target.id)
    expect(sourceAfter?.disabledAt).toBeTruthy()
    expect(sourceAfter?.phone).toBeNull()
    const targetAfter = await prisma.user.findUnique({ where: { id: target.id } })
    expect(targetAfter?.phone).toBe(movedPhone)
    const targetLearners = await prisma.learner.findMany({ where: { accountId: target.id } })
    expect(targetLearners.length).toBeGreaterThanOrEqual(1)
    const sourceAfterLogin = await api.post('/api/auth/login').send({
      username: source.username,
      password: 'TestPass123!'
    })
    expect(sourceAfterLogin.status).toBe(400)
    const sourceProfile = await api
      .get('/api/auth/profile')
      .set('Authorization', `Bearer ${sourceToken}`)
    expect(sourceProfile.status).toBe(401)
  })
})
