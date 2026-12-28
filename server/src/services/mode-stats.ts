import { Prisma } from '@prisma/client'

export interface ModeAttempt {
  attempts: number
  correct: number
}

export type ModeStats = Record<string, ModeAttempt>

// 下面两个标记和各方式的次数存在同一个 JSONB 里。
const RECOGNIZED_KEY = '__recognized'
const SCORED_KEY = '__scored'

function asObject(raw: Prisma.JsonValue | Prisma.InputJsonValue | null | undefined): Record<string, Prisma.InputJsonValue> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, Prisma.InputJsonValue>) : {}
}

/** 这天的拼读是否已经给认读记过分。 */
export function hasRecognizedCredit(raw: Prisma.JsonValue | null | undefined): boolean {
  return asObject(raw)[RECOGNIZED_KEY] === true
}

export function withRecognizedCredit(raw: Prisma.JsonValue | null | undefined): Prisma.InputJsonObject {
  return { ...asObject(raw), [RECOGNIZED_KEY]: true }
}

/** 这天已经记过分的拼读方式；当天又练了新方式时只给新方式记分。 */
export function scoredModes(raw: Prisma.JsonValue | null | undefined): string[] {
  const value: unknown = asObject(raw)[SCORED_KEY]
  return Array.isArray(value) ? value.filter((mode): mode is string => typeof mode === 'string') : []
}

export function withScoredModes(raw: Prisma.InputJsonValue | undefined, modes: string[]): Prisma.InputJsonObject {
  return { ...asObject(raw), [SCORED_KEY]: modes }
}

/** 把 daily_word_review.mode_stats 的 JSONB 读成安全的 { mode: { attempts, correct } }。 */
export function normalizeModeStats(raw: Prisma.JsonValue | null | undefined): ModeStats {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: ModeStats = {}
  for (const [mode, value] of Object.entries(raw)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const attempts = Number((value as { attempts?: unknown }).attempts)
    const correct = Number((value as { correct?: unknown }).correct)
    if (!Number.isFinite(attempts) || attempts <= 0) continue
    out[mode] = {
      attempts: Math.floor(attempts),
      correct: Number.isFinite(correct) ? Math.max(0, Math.floor(correct)) : 0
    }
  }
  return out
}
