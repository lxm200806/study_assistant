import type { Vocabulary } from '@/types/learning'

export interface QuizOption {
  id: string
  label: string
}

function shuffle<T>(items: T[]): T[] {
  const list = [...items]
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const temp = list[i]
    list[i] = list[j]
    list[j] = temp
  }
  return list
}

/** 认读检测：从本组词里取正确词 + 不重复的干扰词，打乱顺序。 */
export function buildWordOptions(
  current: Vocabulary,
  pool: Vocabulary[],
  count = 4
): QuizOption[] {
  const others = shuffle(pool.filter((item: Vocabulary) => item.id !== current.id))
  const picked: Vocabulary[] = [current]
  for (let i = 0; i < others.length && picked.length < count; i++) {
    const word = others[i]
    if (word.id !== current.id) picked.push(word)
  }
  return shuffle(picked).map((item: Vocabulary) => ({ id: item.id, label: item.word }))
}

/**
 * 认读检测（英→中）：看英文单词，选中文释义。
 * 正确项用当前词 ID，释义相同的干扰词会被跳过，避免多个“正确答案”。
 */
export function buildMeaningOptions(
  current: Vocabulary,
  pool: Vocabulary[],
  count = 4
): QuizOption[] {
  const correct = current.meaning.trim()
  if (!correct) return []

  const picked: QuizOption[] = [{ id: current.id, label: correct }]
  const used = new Set<string>([correct.toLowerCase()])
  const others = shuffle(pool.filter((item: Vocabulary) => item.id !== current.id))

  for (let i = 0; i < others.length && picked.length < count; i++) {
    const label = others[i].meaning.trim()
    if (!label) continue
    const key = label.toLowerCase()
    if (used.has(key)) continue
    used.add(key)
    picked.push({ id: others[i].id, label })
  }

  while (picked.length < count) {
    const label = `（干扰项${picked.length}）`
    if (used.has(label.toLowerCase())) break
    used.add(label.toLowerCase())
    picked.push({ id: `filler-${picked.length}`, label })
  }

  return shuffle(picked)
}

/** 确保选项释义互不重复，避免多个“正确答案”。 */
export function buildUniqueMeanings(
  correctMeaning: string,
  candidateMeanings: string[],
  count = 4
): string[] {
  const correct = correctMeaning.trim()
  const used: string[] = []
  const normalize = (value: string): string => value.trim().toLowerCase()
  used.push(normalize(correct))

  const wrong: string[] = []
  for (let i = 0; i < candidateMeanings.length && wrong.length < count - 1; i++) {
    const value = candidateMeanings[i].trim()
    if (value.length === 0) continue
    const key = normalize(value)
    if (used.indexOf(key) >= 0) continue
    used.push(key)
    wrong.push(value)
  }
  while (wrong.length < count - 1) {
    wrong.push(`（干扰项${wrong.length + 1}）`)
  }
  return shuffle([correct, ...wrong])
}
