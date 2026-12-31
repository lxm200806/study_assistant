import { stableUnit, type SmartQueueCandidate } from './smart-queue'

export type TypingSource = 'smart' | 'wrong' | 'favorite' | 'random' | 'list'

export interface QueueCandidate {
  id: string
  sortOrder: number
  practiced: boolean
  /** Due timestamp when the writing card is already due; otherwise null. */
  dueMs: number | null
  recentLapse: boolean
  inWrongBook: boolean
  favorite: boolean
  skipMastered: boolean
}

/** 错词本连续答对多少次后自动毕业。 */
export const WRONG_GRADUATE_STREAK = 3

export interface TypingDayFlags {
  must: boolean
  exclude: boolean
  weak: boolean
}

/** 和认读同一套：答错必须再出现；先错后对可以再出现；一次选对当天排除。 */
export function typingDayFlags(lastCorrect: boolean, allowRepeat: boolean): TypingDayFlags {
  if (!lastCorrect) return { must: true, exclude: false, weak: false }
  if (allowRepeat) return { must: false, exclude: false, weak: true }
  return { must: false, exclude: true, weak: false }
}

export interface WrongBookState {
  inWrongBook: boolean
  wrongStreak: number
}

export function nextWrongBookState(
  current: WrongBookState,
  isCorrect: boolean
): WrongBookState & { graduated: boolean } {
  if (!isCorrect) {
    return { inWrongBook: true, wrongStreak: 0, graduated: false }
  }
  if (!current.inWrongBook) {
    return { inWrongBook: false, wrongStreak: 0, graduated: false }
  }
  const wrongStreak = current.wrongStreak + 1
  if (wrongStreak >= WRONG_GRADUATE_STREAK) {
    return { inWrongBook: false, wrongStreak: 0, graduated: true }
  }
  return { inWrongBook: true, wrongStreak, graduated: false }
}

const WORD_TOKEN = /^[a-z][a-z0-9'’-]{0,48}$/i

export function parseWordTokens(text: string, limit = 400): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of text.split(/[\s,;，；、]+/)) {
    const token = raw.trim().replace(/^[^a-zA-Z]+|[^a-zA-Z]+$/g, '')
    if (!WORD_TOKEN.test(token)) continue
    const key = token.toLowerCase().replace(/’/g, "'")
    if (seen.has(key)) continue
    seen.add(key)
    out.push(key)
    if (out.length >= limit) break
  }
  return out
}

export function splitPieces(text: string, limit = 200): string[] {
  const cleaned = text.replace(/\r\n/g, '\n').trim()
  if (!cleaned) return []
  // eslint-disable-next-line no-control-regex -- \u0000 是缩写保护的哨兵字符
  const protectedText = cleaned.replace(/\b(Mr|Mrs|Ms|Dr|St|Prof)\./g, '$1\u0000')
  return protectedText
    .split(/\n+|(?<=[.!?。！？])\s+/)
    .map(part => part.replace(/\u0000/g, '.').trim())
    .filter(Boolean)
    .slice(0, limit)
}

export function splitSentences(text: string, limit = 200): string[] {
  return splitPieces(text, limit).filter(part => /[A-Za-z]/.test(part)).slice(0, limit)
}

export function normalizeTyped(text: string): string {
  return text
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

export function answersMatch(expected: string, typed: string, kind: 'word' | 'sentence'): boolean {
  if (kind === 'word') {
    const strip = (value: string) => normalizeTyped(value).replace(/[^a-z0-9' -]/g, '')
    return strip(expected) === strip(typed) && strip(expected).length > 0
  }
  const left = normalizeTyped(expected)
  return left.length > 0 && left === normalizeTyped(typed)
}

export type LiveKind = 'ok' | 'bad' | 'pending' | 'extra'

export function liveMarks(expected: string, typed: string): Array<{ ch: string; kind: LiveKind }> {
  const exp = [...expected]
  const got = [...typed]
  const marks: Array<{ ch: string; kind: LiveKind }> = exp.map((ch, index) => {
    if (index >= got.length) return { ch, kind: 'pending' as const }
    const same = ch.toLowerCase() === got[index].toLowerCase()
    return { ch, kind: same ? 'ok' as const : 'bad' as const }
  })
  if (got.length > exp.length) {
    for (const ch of got.slice(exp.length)) marks.push({ ch, kind: 'extra' })
  }
  return marks
}

function byOrder(a: QueueCandidate, b: QueueCandidate): number {
  return a.sortOrder - b.sortOrder || a.id.localeCompare(b.id)
}

function byDueThenOrder(a: QueueCandidate, b: QueueCandidate): number {
  const dueA = a.dueMs ?? Number.MAX_SAFE_INTEGER
  const dueB = b.dueMs ?? Number.MAX_SAFE_INTEGER
  return dueA - dueB || byOrder(a, b)
}

function takeIds(rows: QueueCandidate[], count: number): string[] {
  return rows.slice(0, count).map(row => row.id)
}

export function pickQueueIds(
  candidates: QueueCandidate[],
  source: TypingSource,
  count: number,
  options?: { random?: () => number; includeMastered?: boolean; dailySeed?: string }
): string[] {
  const limit = Math.max(0, Math.floor(count))
  if (limit === 0) return []

  if (source === 'wrong') {
    const pool = candidates.filter(row => row.inWrongBook && (options?.includeMastered || !row.skipMastered))
    return takeIds(pool.sort(byOrder), limit)
  }
  if (source === 'favorite') {
    const pool = candidates.filter(row => row.favorite && (options?.includeMastered || !row.skipMastered))
    return takeIds(pool.sort(byOrder), limit)
  }
  const pool = candidates.filter(row => !row.skipMastered)
  if (source === 'random') {
    const copy = [...pool]
    const random = options?.random ?? Math.random
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      const swap = copy[i]
      copy[i] = copy[j]
      copy[j] = swap
    }
    return takeIds(copy, limit)
  }

  const seedValues = options?.dailySeed
    ? new Map(pool.map(row => [row.id, stableUnit(`${options.dailySeed}:${row.id}`)] as const))
    : null
  const seededOrder = (a: QueueCandidate, b: QueueCandidate) => {
    if (!seedValues) return byOrder(a, b)
    const delta = seedValues.get(a.id)! - seedValues.get(b.id)!
    return delta || byOrder(a, b)
  }
  const lapses = pool.filter(row => row.recentLapse).sort(byDueThenOrder)
  const due = pool.filter(row => !row.recentLapse && row.dueMs != null).sort(byDueThenOrder)
  const fresh = pool.filter(row => !row.practiced && !row.recentLapse && row.dueMs == null).sort(seededOrder)
  const rest = pool.filter(row => row.practiced && !row.recentLapse && row.dueMs == null).sort(seededOrder)
  const seen = new Set<string>()
  const out: string[] = []
  for (const row of [...lapses, ...due, ...fresh, ...rest]) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    out.push(row.id)
    if (out.length >= limit) break
  }
  return out
}

export function clampCount(raw: unknown, fallback = 20): number {
  const value = Number(raw)
  if (!Number.isFinite(value)) return fallback
  return Math.min(50, Math.max(1, Math.floor(value)))
}

export function parseTypingSource(raw: unknown): TypingSource | null {
  if (
    raw === 'smart' ||
    raw === 'wrong' ||
    raw === 'favorite' ||
    raw === 'random'
  ) {
    return raw
  }
  return null
}

export type TypingMode = 'follow' | 'dictation' | 'self' | 'recall'

export function parseTypingMode(raw: unknown, fallback: TypingMode = 'follow'): TypingMode | null {
  if (raw === undefined || raw === null || raw === '') return fallback
  if (raw === 'follow' || raw === 'dictation' || raw === 'self' || raw === 'recall') return raw
  return null
}

export interface LexicalBits {
  phoneticUk: string
  phoneticUs: string
  synonyms: string
  roots: string
  etymology: string
  phrases: string
}

export function mergeLexical(base: Partial<LexicalBits>, extra?: Partial<LexicalBits>): LexicalBits {
  const pick = (key: keyof LexicalBits) => (extra?.[key] || '').trim() || (base[key] || '').trim()
  return {
    phoneticUk: pick('phoneticUk'),
    phoneticUs: pick('phoneticUs'),
    synonyms: pick('synonyms'),
    roots: pick('roots'),
    etymology: pick('etymology'),
    phrases: pick('phrases')
  }
}

export interface DueSentence {
  articleKey: string
  sentenceIndex: number
  practiceCount: number
  due: Date | null
  recentLapse: boolean
}

export function sentenceIsDue(
  card: Pick<DueSentence, 'practiceCount' | 'due' | 'recentLapse'>,
  now: number
): boolean {
  if (card.practiceCount <= 0) return false
  if (card.recentLapse) return true
  return card.due != null && card.due.getTime() <= now
}

export function pickDueSentences<T extends DueSentence>(cards: T[], now: number, limit: number): T[] {
  const cap = Math.max(0, Math.floor(limit))
  return cards
    .filter(card => sentenceIsDue(card, now))
    .sort((a, b) => {
      const dueA = a.due?.getTime() ?? 0
      const dueB = b.due?.getTime() ?? 0
      return dueA - dueB || a.articleKey.localeCompare(b.articleKey) || a.sentenceIndex - b.sentenceIndex
    })
    .slice(0, cap)
}

export function articleKeyFor(id: string): { key: string; builtinKey: string | null; userId: string | null } {
  if (id.startsWith('builtin:')) {
    const builtinKey = id.slice('builtin:'.length)
    return { key: id, builtinKey, userId: null }
  }
  const userId = id.startsWith('user:') ? id.slice('user:'.length) : id
  return { key: `user:${userId}`, builtinKey: null, userId }
}

export interface SentenceDraft {
  text: string
  translation: string
}

export interface SentenceEditPlan<T extends { sentenceIndex: number; text: string }> {
  kept: Array<{ card: T; sentenceIndex: number; translation: string }>
  reset: Array<SentenceDraft & { sentenceIndex: number }>
  retired: T[]
}

/** Match sentences by exact text so an unchanged line keeps its card, even if it moves. */
export function planSentenceEdit<T extends { sentenceIndex: number; text: string }>(
  existing: T[],
  next: SentenceDraft[]
): SentenceEditPlan<T> {
  const unused = [...existing].sort((a, b) => a.sentenceIndex - b.sentenceIndex)
  const kept: SentenceEditPlan<T>['kept'] = []
  const reset: SentenceEditPlan<T>['reset'] = []
  for (let sentenceIndex = 0; sentenceIndex < next.length; sentenceIndex++) {
    const sentence = next[sentenceIndex]
    const matchAt = unused.findIndex(card => card.text === sentence.text)
    if (matchAt >= 0) {
      const [card] = unused.splice(matchAt, 1)
      kept.push({ card, sentenceIndex, translation: sentence.translation })
    } else {
      reset.push({ sentenceIndex, text: sentence.text, translation: sentence.translation })
    }
  }
  return { kept, reset, retired: unused }
}

const FUNCTION_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'than', 'so', 'as', 'at', 'by', 'for', 'from',
  'in', 'into', 'of', 'on', 'onto', 'off', 'out', 'over', 'to', 'up', 'down', 'with', 'without',
  'about', 'after', 'before', 'between', 'through', 'during', 'under', 'again', 'further', 'once',
  'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'do', 'does', 'did', 'doing',
  'have', 'has', 'had', 'having', 'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must',
  'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us', 'them',
  'my', 'your', 'his', 'its', 'our', 'their', 'mine', 'yours', 'ours', 'theirs',
  'this', 'that', 'these', 'those', 'there', 'here', 'what', 'which', 'who', 'whom', 'whose',
  'when', 'where', 'why', 'how', 'not', 'no', 'nor', 'very', 'just', 'also', 'too'
])

export function contentWords(sentence: string): string[] {
  return parseWordTokens(sentence, 80).filter(token => !FUNCTION_WORDS.has(token))
}

/** Spellings to add to the wrong-word book. Unknown tokens and words already listed are left out. */
export function wordsForWrongBook(sentence: string, known: Set<string>, alreadyWrong: Set<string>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const token of contentWords(sentence)) {
    if (seen.has(token) || !known.has(token) || alreadyWrong.has(token)) continue
    seen.add(token)
    out.push(token)
  }
  return out
}

export interface TypingSessionInput {
  learnerId: string
  date: string
  durationMs: number
  typedChars: number
  correctChars: number
  itemCount: number
  correctCount: number
  createdAt: string | Date
}

const MIN_SPEED_MS = 3000

export function parseHistoryDate(raw: unknown): string | null {
  const value = String(raw || '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return value
}

export function recentDateKeys(end: string, count: number): string[] {
  const [year, month, day] = end.split('-').map(Number)
  const cursor = new Date(Date.UTC(year, month - 1, day))
  const dates: string[] = []
  const total = Math.max(1, Math.floor(count))
  for (let offset = total - 1; offset >= 0; offset--) {
    const next = new Date(cursor)
    next.setUTCDate(cursor.getUTCDate() - offset)
    dates.push(next.toISOString().slice(0, 10))
  }
  return dates
}

export function charsPerMinute(correctChars: number, durationMs: number): number {
  if (durationMs < MIN_SPEED_MS || correctChars <= 0) return 0
  return Math.round(correctChars / (durationMs / 60000))
}

export function heatLevel(items: number): 0 | 1 | 2 | 3 | 4 {
  if (items <= 0) return 0
  if (items < 5) return 1
  if (items < 15) return 2
  if (items < 30) return 3
  return 4
}

export function aggregateLearnerHistory(learnerId: string, rows: TypingSessionInput[], dates: string[]) {
  const mine = rows.filter(row => row.learnerId === learnerId)
  const byDate = new Map<string, { items: number; durationMs: number; correctChars: number }>()
  for (const row of mine) {
    const bucket = byDate.get(row.date) || { items: 0, durationMs: 0, correctChars: 0 }
    bucket.items += row.itemCount
    bucket.durationMs += row.durationMs
    bucket.correctChars += row.correctChars
    byDate.set(row.date, bucket)
  }
  const allowed = new Set(dates)
  return {
    days: dates.map(date => {
      const bucket = byDate.get(date) || { items: 0, durationMs: 0, correctChars: 0 }
      return {
        date,
        items: bucket.items,
        minutes: Math.round(bucket.durationMs / 60000),
        charsPerMinute: charsPerMinute(bucket.correctChars, bucket.durationMs),
        level: heatLevel(bucket.items)
      }
    }),
    speed: mine
      .filter(row => allowed.has(row.date))
      .map(row => ({
        at: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
        charsPerMinute: charsPerMinute(row.correctChars, row.durationMs),
        items: row.itemCount
      }))
      .filter(point => point.charsPerMinute > 0)
      .slice(-20)
  }
}

export interface TypingMarkFlags {
  favorite: boolean
  skipMastered: boolean
  inWrongBook: boolean
  wrongSource: string
  wrongStreak: number
}

export function emptyTypingFlags(): TypingMarkFlags {
  return { favorite: false, skipMastered: false, inWrongBook: false, wrongSource: '', wrongStreak: 0 }
}

/** 把 LearnerWordMark 行归一成标记；不在错词本时清空错词来源与连对。 */
export function typingFlagsFrom(mark?: {
  favorite: boolean
  skipMastered: boolean
  inWrongBook: boolean
  wrongSource?: string
  wrongStreak?: number
} | null): TypingMarkFlags {
  if (!mark) return emptyTypingFlags()
  return {
    favorite: mark.favorite,
    skipMastered: mark.skipMastered,
    inWrongBook: mark.inWrongBook,
    wrongSource: mark.inWrongBook ? (mark.wrongSource || '') : '',
    wrongStreak: mark.inWrongBook ? (mark.wrongStreak ?? 0) : 0
  }
}

export interface TypingQueueStatSnapshot {
  practiceCount: number
  due: Date | null
  recentLapse: boolean
}

export interface TypingModeStatRow extends TypingQueueStatSnapshot {
  wordId: string
  mode: string
  lastReview: Date | null
}

/** 拼读方式，按难度从低到高。 */
export const TYPING_MODE_ORDER = ['follow', 'self', 'recall', 'dictation'] as const

/**
 * 读取时把一个词各方式的记录合成一份：任一方式练过即算练过，
 * 到期和最近答错取最近复习的方式；同一时刻复习的取更难的方式。
 */
export function mergeModeStats(rows: TypingModeStatRow[]): Map<string, TypingQueueStatSnapshot> {
  const difficulty = (mode: string) => TYPING_MODE_ORDER.indexOf(mode as TypingMode)
  const ordered = [...rows].sort((a, b) =>
    (a.lastReview?.getTime() ?? 0) - (b.lastReview?.getTime() ?? 0) || difficulty(a.mode) - difficulty(b.mode)
  )
  const merged = new Map<string, TypingQueueStatSnapshot>()
  for (const { wordId, practiceCount, due, recentLapse } of ordered) {
    const total = (merged.get(wordId)?.practiceCount ?? 0) + practiceCount
    merged.set(wordId, { practiceCount: total, due, recentLapse })
  }
  return merged
}

/** 由拼写统计 + 标记构造队列候选；due 只有已到期才计入 dueMs。 */
export function typingCandidateFrom(
  id: string,
  sortOrder: number,
  stat: TypingQueueStatSnapshot | undefined,
  mark: TypingMarkFlags,
  now: number
): QueueCandidate {
  const dueMs = stat?.due && stat.due.getTime() <= now ? stat.due.getTime() : null
  return {
    id,
    sortOrder,
    practiced: (stat?.practiceCount ?? 0) > 0,
    dueMs,
    recentLapse: !!stat?.recentLapse,
    inWrongBook: mark.inWrongBook,
    favorite: mark.favorite,
    skipMastered: mark.skipMastered
  }
}

export interface TypingSummaryCounts {
  due: number
  unseen: number
  skipped: number
}

/** 统计一本词书在指定拼写模式下的到期 / 未练 / 已跳过数量。 */
export function summarizeTypingBook(
  wordIds: string[],
  statById: Map<string, TypingQueueStatSnapshot>,
  markById: Map<string, { skipMastered?: boolean } | undefined>,
  nowMs: number
): TypingSummaryCounts {
  let due = 0
  let unseen = 0
  let skipped = 0
  for (const id of wordIds) {
    const mark = markById.get(id)
    if (mark?.skipMastered) {
      skipped += 1
      continue
    }
    const stat = statById.get(id)
    const isDue = !!stat && (stat.recentLapse || (stat.due != null && stat.due.getTime() <= nowMs))
    if (isDue) due += 1
    else if (!stat || stat.practiceCount === 0) unseen += 1
  }
  return { due, unseen, skipped }
}

export interface TypingDayClassification {
  mustIds: Set<string>
  excludedIds: Set<string>
}

/** 按当天答题记录划分：必须再出现的词 / 当天已掌握应排除的词。 */
export function classifyTypingDayRows(
  rows: Array<{ wordId: string }>,
  dayFlags: Map<string, TypingDayFlags>
): TypingDayClassification {
  const mustIds = new Set<string>()
  const excludedIds = new Set<string>()
  for (const row of rows) {
    const flags = dayFlags.get(row.wordId)
    if (flags?.must) mustIds.add(row.wordId)
    else if (flags?.exclude) excludedIds.add(row.wordId)
  }
  return { mustIds, excludedIds }
}

export interface TypingSmartCandidateArgs<T extends { wordId: string; sortOrder: number }> {
  eligible: T[]
  statById: Map<string, TypingQueueStatSnapshot>
  flagById: Map<string, TypingMarkFlags>
  dayFlags: Map<string, TypingDayFlags>
  mustIds: Set<string>
  excludedIds: Set<string>
  now: number
}

/** 拼写智能队列候选：错词本 > 到期 > 已练 > 新词的简化优先级，并带当天 weak 标记。 */
export function buildTypingSmartCandidates<T extends { wordId: string; sortOrder: number }>(
  args: TypingSmartCandidateArgs<T>
): SmartQueueCandidate[] {
  const { eligible, statById, flagById, dayFlags, mustIds, excludedIds, now } = args
  return eligible
    .filter(link => !mustIds.has(link.wordId) && !excludedIds.has(link.wordId))
    .map(link => {
      const candidate = typingCandidateFrom(
        link.wordId,
        link.sortOrder,
        statById.get(link.wordId),
        flagById.get(link.wordId) || emptyTypingFlags(),
        now
      )
      return {
        id: candidate.id,
        order: candidate.sortOrder,
        score: candidate.recentLapse
          ? 100
          : candidate.inWrongBook
            ? 80
            : candidate.dueMs != null
              ? 60
              : candidate.practiced
                ? 10
                : 0,
        isNew: !candidate.practiced,
        due: candidate.dueMs != null,
        dueMs: candidate.dueMs,
        weak: candidate.recentLapse || !!dayFlags.get(link.wordId)?.weak,
        recentWrong: candidate.inWrongBook,
        lapses: 0
      }
    })
}

export interface TypingSessionInputRaw {
  date?: unknown
  durationMs?: unknown
  typedChars?: unknown
  correctChars?: unknown
  itemCount?: unknown
  correctCount?: unknown
  kind?: unknown
}

export interface TypingSessionPayload {
  date: string
  durationMs: number
  typedChars: number
  correctChars: number
  itemCount: number
  correctCount: number
  kind: 'words' | 'article'
}

function clampInt(raw: unknown, max: number): number {
  const value = Number(raw)
  if (!Number.isFinite(value)) return 0
  return Math.min(max, Math.max(0, Math.floor(value)))
}

/** 校验并钳制一次拼写会话上报；日期 / 类型 / 条目数不合法时返回 null。 */
export function normalizeTypingSessionInput(input: TypingSessionInputRaw): TypingSessionPayload | null {
  const date = parseHistoryDate(input.date)
  const kind = input.kind === 'article' ? 'article' : input.kind === 'words' ? 'words' : ''
  const itemCount = clampInt(input.itemCount, 200)
  if (!date || !kind || itemCount <= 0) return null
  return {
    date,
    durationMs: clampInt(input.durationMs, 2 * 60 * 60 * 1000),
    typedChars: clampInt(input.typedChars, 20000),
    correctChars: clampInt(input.correctChars, 20000),
    itemCount,
    correctCount: Math.min(itemCount, clampInt(input.correctCount, 200)),
    kind
  }
}

/** 按小写拼写归并查到的词条；同拼写优先保留默认义项（senseKey 为空）。 */
export function defaultWordsBySpelling<T extends { word: string; senseKey?: string | null }>(
  found: T[]
): Map<string, T> {
  const bySpelling = new Map<string, T>()
  for (const word of found) {
    const key = word.word.toLowerCase()
    if (!bySpelling.has(key) || word.senseKey === '') bySpelling.set(key, word)
  }
  return bySpelling
}
