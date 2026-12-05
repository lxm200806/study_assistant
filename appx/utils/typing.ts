const replacements: Array<{ from: string; to: string }> = [
  { from: '’', to: "'" },
  { from: '‘', to: "'" },
  { from: '“', to: '"' },
  { from: '”', to: '"' },
  { from: ' ', to: ' ' },
  { from: '。', to: '.' },
  { from: '，', to: ',' },
  { from: '？', to: '?' },
  { from: '【', to: '[' },
  { from: '】', to: ']' },
  { from: '￥', to: '$' },
  { from: '！', to: '!' },
  { from: '（', to: '(' },
  { from: '）', to: ')' },
  { from: '《', to: '<' },
  { from: '》', to: '>' }
]

export function normalizeTypingText(value: string): string {
  let result = value
  for (let i = 0; i < replacements.length; i++) {
    result = result.split(replacements[i].from).join(replacements[i].to)
  }
  return result.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function isTypingMatch(input: string, expected: string): boolean {
  return normalizeTypingText(input) === normalizeTypingText(expected)
}

export function todayKey(date = new Date()): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}
