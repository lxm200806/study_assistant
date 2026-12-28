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

export interface ClassGroupLookup {
  id: string
  name: string
  inviteCode: string
}

export type ClassGroupMatch<T extends ClassGroupLookup> =
  | { kind: 'found'; group: T; by: 'code' | 'id' | 'name' | 'contains' }
  | { kind: 'ambiguous'; groups: T[] }
  | { kind: 'not_found' }

/** 按邀请码 / 群 id / 群名（先精确再包含）查找班级群；包含匹配到多个时返回候选。 */
export function matchClassGroup<T extends ClassGroupLookup>(
  groups: T[],
  rawQuery: string
): ClassGroupMatch<T> {
  const query = rawQuery.trim()
  if (query.length === 0) return { kind: 'not_found' }
  const code = normalizeClassCode(query)
  const byCode = groups.find(group => normalizeClassCode(group.inviteCode) === code)
  if (byCode) return { kind: 'found', group: byCode, by: 'code' }
  const byId = groups.find(group => group.id === query)
  if (byId) return { kind: 'found', group: byId, by: 'id' }
  const exact = groups.filter(group => group.name.trim() === query)
  if (exact.length === 1) return { kind: 'found', group: exact[0], by: 'name' }
  if (exact.length > 1) return { kind: 'ambiguous', groups: exact }
  const lower = query.toLowerCase()
  const fuzzy = groups.filter(group => group.name.toLowerCase().includes(lower))
  if (fuzzy.length === 1) return { kind: 'found', group: fuzzy[0], by: 'contains' }
  if (fuzzy.length > 1) return { kind: 'ambiguous', groups: fuzzy }
  return { kind: 'not_found' }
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
