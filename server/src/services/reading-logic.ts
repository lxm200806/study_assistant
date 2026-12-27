/**
 * 「能读懂多少」纯逻辑：分词、还原原形、认人名、按认识概率算词汇覆盖率。
 * 覆盖率＝文章里认识的词次占比，只说明认不认识单词，不代表读懂了句子。
 */

export interface Lexicon {
  positions: ReadonlyMap<string, number>
  forms: ReadonlyMap<string, string>
  names: ReadonlySet<string>
}

export interface TextToken {
  text: string
  sentenceStart: boolean
}

export function tokenize(text: string): TextToken[] {
  const tokens: TextToken[] = []
  let sentenceStart = true
  for (const match of text.replace(/[\u2018\u2019]/g, "'").matchAll(/[A-Za-z]+(?:'[A-Za-z]+)*|[.!?。！？\n]/g)) {
    const value = match[0]
    if (!/[A-Za-z]/.test(value)) {
      sentenceStart = true
      continue
    }
    tokens.push({ text: value, sentenceStart })
    sentenceStart = false
  }
  return tokens
}

const NEGATIONS: Record<string, string> = { "can't": 'can', "won't": 'will', "shan't": 'shall', "ain't": 'be' }

/** don't → do，it's → it，students' 之类的所有格去掉。 */
export function stripContraction(lower: string): string {
  if (NEGATIONS[lower]) return NEGATIONS[lower]
  return lower.replace(/n't$/, '').replace(/'(s|re|ve|ll|d|m)$/, '').replace(/'/g, '')
}

/** 规则变化的可能原形；不规则变化靠题库的 forms。 */
function baseGuesses(word: string): string[] {
  const out: string[] = []
  const add = (suffix: string, ...endings: string[]) => {
    if (word.length <= suffix.length + 1 || !word.endsWith(suffix)) return
    const stem = word.slice(0, -suffix.length)
    out.push(...endings.map(ending => stem + ending))
    if (/([b-df-hj-np-tv-z])\1$/.test(stem)) out.push(stem.slice(0, -1))
  }
  add('ies', 'y')
  add('ied', 'y')
  add('es', '', 'e')
  add('s', '')
  add('ed', '', 'e')
  add('ing', '', 'e')
  add('est', '', 'e')
  add('er', '', 'e')
  // 题库没收的副词按形容词算：remarkably → remarkable
  add('bly', 'ble')
  add('ily', 'y')
  add('ly', '')
  return out
}

/** 题库里对应的单词；题库之外返回 null。 */
export function lemmaOf(word: string, lexicon: Lexicon): string | null {
  if (lexicon.positions.has(word)) return word
  const form = lexicon.forms.get(word)
  if (form && lexicon.positions.has(form)) return form
  return baseGuesses(word).find(base => lexicon.positions.has(base)) ?? null
}

/**
 * setting、interested 这类本身是词条、又像变形的词，返回原形。
 * 认得原形的人在文章里大多看得懂，判断时取两者中更熟的一个。
 */
export function inflectionBase(word: string, lexicon: Lexicon): string | null {
  if (!/(s|ed|ing)$/.test(word)) return null
  return baseGuesses(word).find(base => base.length >= 3 && lexicon.positions.has(base)) ?? null
}

export interface ReadingWord {
  /** 题库里的原形；题库外的词用小写拼写 */
  lemma: string
  inPool: boolean
  count: number
  /** 见 inflectionBase */
  base?: string
}

/** 按原形合并词次，人名不计。 */
export function countWords(tokens: readonly TextToken[], lexicon: Lexicon): ReadingWord[] {
  const capital = (token: TextToken) => /^[A-Z]/.test(token.text)
  const bare = (token: TextToken) => stripContraction(token.text.toLowerCase())
  // 句中大写且题库里没有的词当作名字；句首再出现时一起认
  const properNames = new Set(
    tokens
      .filter(token => capital(token) && !token.sentenceStart && lemmaOf(bare(token), lexicon) == null)
      .map(bare)
  )
  const words = new Map<string, ReadingWord>()
  for (const token of tokens) {
    const word = bare(token)
    if (!word) continue
    if (capital(token) && (properNames.has(word) || lexicon.names.has(word))) continue
    const base = lemmaOf(word, lexicon)
    const lemma = base ?? word
    const entry = words.get(lemma) ?? { lemma, inPool: base != null, count: 0 }
    entry.count += 1
    const root = inflectionBase(lemma, lexicon)
    if (root) entry.base = root
    words.set(lemma, entry)
  }
  return [...words.values()]
}

export type ReadingLevel = 'easy' | 'comfortable' | 'supported' | 'hard'

/** 常用的顺畅阅读门槛是覆盖 95%～98%。 */
export function readingLevel(coverage: number): ReadingLevel {
  if (coverage >= 98) return 'easy'
  if (coverage >= 95) return 'comfortable'
  if (coverage >= 90) return 'supported'
  return 'hard'
}

export function coverageOf(words: readonly ReadingWord[], knownOf: (word: ReadingWord) => number) {
  const tokens = words.reduce((sum, word) => sum + word.count, 0)
  const known = words.reduce((sum, word) => sum + word.count * knownOf(word), 0)
  return { tokens, coverage: tokens > 0 ? Math.round((known / tokens) * 100) : 0 }
}
