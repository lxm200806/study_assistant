import { getBootState } from '../bootstrap'
import prisma from '../prisma/client'
import { countPresence, countStudyingPresence, kvPing } from './kv.service'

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

async function probeStudentApi(): Promise<{ api: OpsProbe; starting: boolean }> {
  const url = process.env.OPS_API_URL?.trim()
  if (!url) return { api: probe('ok'), starting: !getBootState().ready }
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
    if (res.ok) return { api: probe('ok'), starting: false }
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    if (res.status === 503 && body?.error === 'starting') return { api: probe('ok'), starting: true }
    return { api: probe('down'), starting: false }
  } catch {
    return { api: probe('down'), starting: false }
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

async function countStudying(): Promise<OpsStudying | null> {
  return countStudyingPresence()
}

export async function getOpsLive(): Promise<OpsLive> {
  const [web, database, redis, studentApi] = await Promise.all([
    probeWeb(),
    probeDatabase(),
    kvPing(),
    probeStudentApi()
  ])
  return {
    web,
    api: studentApi.api,
    database,
    redis: probe(redis),
    starting: studentApi.starting
  }
}

export async function getOpsBoard(now = Date.now()): Promise<OpsBoard> {
  const [live, activeLogins, studying] = await Promise.all([
    getOpsLive(),
    countPresence(now),
    countStudying()
  ])
  return { ...live, activeLogins, studying }
}
