// 音节配色随主题切换，日间用高饱和色，夜间用提亮色，避免深色底上字看不清。
export const SYLLABLE_COLORS = [
  'var(--appx-syllable-0, #1d4ed8)',
  'var(--appx-syllable-1, #c2410c)',
  'var(--appx-syllable-2, #0f6e6a)',
  'var(--appx-syllable-3, #7c3aed)',
  'var(--appx-syllable-4, #be185d)',
  'var(--appx-syllable-5, #0e7490)'
]

export function syllableColor(index: number): string {
  return SYLLABLE_COLORS[index % SYLLABLE_COLORS.length]
}

function isLetterOrDigit(char: string): boolean {
  return /[A-Za-z0-9]/.test(char)
}

/**
 * 用音节拼写（如 ha·ppy、hard·work·ing）拆分展示词形；兼容旧数据的 `-` 分隔。
 * 尽量保留原词的大小写与连字符/撇号；音节数对不上时回退为整词。
 */
export function splitWordSyllables(display: string, syllableSpelling?: string | null): string[] {
  const text = String(display ?? '').trim()
  if (!text) return []
  const source = String(syllableSpelling ?? '').trim()
  const separator = source.includes('·') ? '·' : '-'
  if (!source || !source.includes(separator)) return [text]

  const counts = source
    .split(separator)
    .map(part => part.replace(/[^A-Za-z0-9]/g, '').length)
    .filter(count => count > 0)
  if (counts.length <= 1) return [text]

  const displayLetters = text.replace(/[^A-Za-z0-9]/g, '').length
  const totalLetters = counts.reduce((sum, count) => sum + count, 0)
  if (displayLetters !== totalLetters) return [text]

  const parts: string[] = []
  let cursor = 0
  for (let i = 0; i < counts.length; i++) {
    const need = counts[i]
    let collected = 0
    let chunk = ''
    while (cursor < text.length && collected < need) {
      const char = text[cursor]
      if (isLetterOrDigit(char)) {
        chunk += char
        collected += 1
      } else if (collected === 0) {
        // 音节前的连字符、撇号跟着当前音节一起着色
        chunk += char
      } else {
        // 两个音节之间的分隔符交给下一个音节
        break
      }
      cursor += 1
    }
    parts.push(chunk)
  }
  if (cursor < text.length) parts.push(text.slice(cursor))
  return parts.length > 1 ? parts : [text]
}

/** 解析音节音标串（如 `bə·ˈnɑː·nə`）；分段数与音节数一致时返回各段，否则返回空数组。 */
export function parseSyllablePhonetics(raw: string | null | undefined, count: number): string[] {
  const value = String(raw ?? '').trim()
  if (!value) return []
  const parts = (value.includes('·') ? value.split('·') : value.split('-')).map(part => part.trim()).filter(Boolean)
  return parts.length === count ? parts : []
}

/** 音节展示文本：仅首音节的首字母大写。 */
export function syllableDisplayText(part: string, index: number): string {
  if (index !== 0 || part.length === 0) return part
  return part.charAt(0).toUpperCase() + part.slice(1)
}

/** 音节高亮类名：未播放为 is-all，当前音节 is-on，其余 is-dim。 */
export function syllableHighlightClass(index: number, activeIndex: number): string {
  if (activeIndex < 0) return 'is-all'
  return activeIndex === index ? 'is-on' : 'is-dim'
}
