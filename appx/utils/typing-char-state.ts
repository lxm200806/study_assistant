export type CharState = 'correct' | 'wrong' | 'pending'

export interface CharMark {
  char: string
  state: CharState
}

/** 根据已输入内容，逐字符标出正确/错误/未输入。 */
export function buildCharMarks(expected: string, typed: string): CharMark[] {
  const target = expected.split('')
  const input = typed.split('')
  const marks: CharMark[] = []
  for (let i = 0; i < target.length; i++) {
    const char = target[i]
    if (i >= input.length) {
      marks.push({ char, state: 'pending' })
      continue
    }
    marks.push({ char, state: input[i] === char ? 'correct' : 'wrong' })
  }
  return marks
}
