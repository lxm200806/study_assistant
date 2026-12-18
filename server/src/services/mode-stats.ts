import { Prisma } from '@prisma/client'

export interface ModeAttempt {
  attempts: number
  correct: number
}

export type ModeStats = Record<string, ModeAttempt>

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
