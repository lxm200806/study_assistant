import catalog from '@/data/primary/catalog.json'

const LAST_BOOK_KEY = 'lastPrimaryBookCode'
const LAST_UNIT_PREFIX = 'lastPrimaryUnit:'
const TEXT_MODE_KEY = 'pep-g3a-text-mode'

export type PepTextMode = 'authored' | 'textbook'

const codes: string[] = []
const catalogData = catalog as unknown as { books: Array<{ code: string }> }
for (let i = 0; i < catalogData.books.length; i++) codes.push(catalogData.books[i].code)

export function hasPrimaryBook(code: string): boolean {
  return codes.indexOf(code) >= 0
}

export function rememberPrimaryBook(code: string): void {
  const next = code.trim()
  if (next.length === 0 || !hasPrimaryBook(next)) return
  uni.setStorageSync(LAST_BOOK_KEY, next)
}

export function lastPrimaryBookCode(): string {
  const raw = uni.getStorageSync(LAST_BOOK_KEY)
  const code = typeof raw === 'string' ? raw.trim() : ''
  return code.length > 0 && hasPrimaryBook(code) ? code : ''
}

export function rememberPrimaryUnit(code: string, unitId: string): void {
  const nextCode = code.trim()
  const nextUnit = unitId.trim()
  if (nextCode.length === 0 || nextUnit.length === 0 || !hasPrimaryBook(nextCode)) return
  uni.setStorageSync(`${LAST_UNIT_PREFIX}${nextCode}`, nextUnit)
}

export function lastPrimaryUnitId(code: string): string {
  const nextCode = code.trim()
  if (nextCode.length === 0 || !hasPrimaryBook(nextCode)) return ''
  const raw = uni.getStorageSync(`${LAST_UNIT_PREFIX}${nextCode}`)
  return typeof raw === 'string' ? raw.trim() : ''
}

export function readPrimaryTextMode(): PepTextMode {
  const raw = uni.getStorageSync(TEXT_MODE_KEY)
  return raw === 'textbook' ? 'textbook' : 'authored'
}

export function writePrimaryTextMode(mode: PepTextMode): void {
  uni.setStorageSync(TEXT_MODE_KEY, mode)
}
