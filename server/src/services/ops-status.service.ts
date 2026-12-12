import { getBootState } from '../bootstrap'
import prisma from '../prisma/client'
import { countPresence, kvPing } from './kv.service'

export type OpsProbe = {
  ok: boolean
  state: 'ok' | 'down' | 'unconfigured'
}

export type OpsLive = {
  web: OpsProbe
  api: OpsProbe
  database: OpsProbe
  redis: OpsProbe
  starting: boolean
}

export type OpsStudying = {
  english: number
  typing: number
  chinese: number
}

export type OpsBoard = OpsLive & {
  activeLogins: number | null
  studying: OpsStudying | null
}

const ACTIVITY_WINDOW_MS = 5 * 60 * 1000
const PROBE_TIMEOUT_MS = 2_000

function probe(state: 'ok' | 'down' | 'unconfigured'): OpsProbe {
  return { ok: state === 'ok', state }
}

async function withTimeout<T>(task: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      task,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), ms)
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function probeWeb(): Promise<OpsProbe> {
  const url = process.env.OPS_WEB_URL?.trim()
  if (!url) return probe('unconfigured')
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
    return res.ok ? probe('ok') : probe('down')
  } catch {
    return probe('down')
  }
}

async function probeDatabase(): Promise<OpsProbe> {
  try {
    await withTimeout(prisma.$queryRaw`SELECT 1`, PROBE_TIMEOUT_MS)
    return probe('ok')
  } catch {
    return probe('down')
  }
}

async function countStudying(now: number): Promise<OpsStudying | null> {
  const since = new Date(now - ACTIVITY_WINDOW_MS)
  try {
    const [english, typingWords, typingArticles, chinese] = await Promise.all([
      prisma.trainingRecord.groupBy({
        by: ['learnerId'],
        where: { createdAt: { gte: since } }
      }),
      prisma.dailyWordReview.groupBy({
        by: ['learnerId'],
        where: { skill: 'typing', updatedAt: { gte: since } }
      }),
      prisma.articleSentenceCard.groupBy({
        by: ['learnerId'],
        where: { lastPractice: { gte: since } }
      }),
      prisma.chineseReviewLog.groupBy({
        by: ['learnerId'],
        where: {
          createdAt: { gte: since },
          point: { questionType: 'dictation' }
        }
      })
    ])
    const typing = new Set([
      ...typingWords.map(row => row.learnerId),
      ...typingArticles.map(row => row.learnerId)
    ]).size
    return { english: english.length, typing, chinese: chinese.length }
  } catch {
    return null
  }
}

export async function getOpsLive(): Promise<OpsLive> {
  const [web, database, redis] = await Promise.all([probeWeb(), probeDatabase(), kvPing()])
  return {
    web,
    api: probe('ok'),
    database,
    redis: probe(redis),
    starting: !getBootState().ready
  }
}

export async function getOpsBoard(now = Date.now()): Promise<OpsBoard> {
  const [live, activeLogins, studying] = await Promise.all([
    getOpsLive(),
    countPresence(now),
    countStudying(now)
  ])
  return { ...live, activeLogins, studying }
}
