import { createHash } from 'crypto'

export const SMS_TTL_MS = 5 * 60 * 1000

export type SmsChallenge = {
  hash: string
  expiresAt: number
  sentAt: number
}

export function normalizeMainlandPhone(input: string): string | null {
  const phone = input.replace(/\s+/g, '')
  return /^1[3-9]\d{9}$/.test(phone) ? phone : null
}

export function hashSmsCode(phone: string, code: string): string {
  return createHash('sha256').update(`${phone}:${code}`).digest('hex')
}

export function makeSmsChallenge(phone: string, code: string, now: number): SmsChallenge {
  return {
    hash: hashSmsCode(phone, code),
    expiresAt: now + SMS_TTL_MS,
    sentAt: now
  }
}

export function checkSmsChallenge(
  phone: string,
  code: string,
  challenge: SmsChallenge | null,
  now: number
): 'ok' | 'missing' | 'expired' | 'mismatch' {
  if (!challenge) return 'missing'
  if (now >= challenge.expiresAt) return 'expired'
  if (challenge.hash !== hashSmsCode(phone, code)) return 'mismatch'
  return 'ok'
}
