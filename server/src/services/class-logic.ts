import { randomBytes } from 'node:crypto'

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const DAY_MS = 24 * 60 * 60 * 1000

export function generateClassCode(length: number, bytes: Uint8Array = randomBytes(length)): string {
  let out = ''
  for (let i = 0; i < length; i++) {
    out += CODE_ALPHABET[bytes[i % bytes.length] % CODE_ALPHABET.length]
  }
  return out
}

export function generateInviteCode(): string {
  return generateClassCode(6)
}

export function generateVipCode(): string {
  return generateClassCode(10)
}

export function normalizeClassCode(raw: string): string {
  return raw.trim().toUpperCase()
}

export function isVipActive(expiresAt: Date | null | undefined, now: Date): boolean {
  return expiresAt != null && expiresAt.getTime() > now.getTime()
}

/** 续期：未到期从当前到期时间累加，已到期/未开通从现在开始算。 */
export function extendVipExpiry(
  currentExpiresAt: Date | null | undefined,
  days: number,
  now: Date
): Date {
  const base =
    currentExpiresAt != null && currentExpiresAt.getTime() > now.getTime()
      ? currentExpiresAt.getTime()
      : now.getTime()
  return new Date(base + days * DAY_MS)
}
