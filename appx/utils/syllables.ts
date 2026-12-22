export const SYLLABLE_COLORS = [
  '#1d4ed8',
  '#c2410c',
  '#0f6e6a',
  '#7c3aed',
  '#be185d',
  '#0e7490'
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
