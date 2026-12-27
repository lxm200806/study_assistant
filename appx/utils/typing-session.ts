export type SpellMode = 'follow' | 'self' | 'recall' | 'dictation'

export interface SpellCard {
  wordIndex: number
  mode: SpellMode
}

export interface SpellWord {
  /** 拼写分。没有记录时按 0，走跟写。 */
  score?: number
}

/** 按拼写分决定这一词要过哪些关。 */
export function spellModesForScore(score: number): SpellMode[] {
  if (score >= 90) return ['dictation']
  if (score >= 80) return ['recall', 'dictation']
  if (score >= 60) return ['self', 'recall', 'dictation']
  return ['follow', 'self', 'recall', 'dictation']
}

/** 打完并且中途最多改错一次，仍算对。改错两次及以上算错。 */
export function spellAnswerCorrect(finishedCorrect: boolean, typos: number): boolean {
  return finishedCorrect && typos <= 1
}

export interface SpellWordResult {
  correct: boolean
  graded: boolean
}

/** 默写、听写决定这个词算不算答对。跟写、闪记不改已经判过的结果。 */
export function noteSpellWordResult(
  prev: SpellWordResult | undefined,
  mode: SpellMode,
  correct: boolean
): SpellWordResult {
  const graded = mode === 'recall' || mode === 'dictation'
  if (graded) {
    const soFar = prev != null && prev.graded ? prev.correct : true
    return { correct: soFar && correct, graded: true }
  }
  if (prev != null && prev.graded) return prev
  return { correct: prev == null || prev.correct ? correct : false, graded: false }
}

function shuffle<T>(list: T[], random: () => number): T[] {
  const copy = list.slice()
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const swap = copy[i]
    copy[i] = copy[j]
    copy[j] = swap
  }
  return copy
}

/** 指定词表的听写：每个词一张卡，打乱顺序。 */
export function buildListCards(
  count: number,
  mode: 'dictation' | 'recall',
  random: () => number = Math.random
): SpellCard[] {
  const cards: SpellCard[] = Array.from({ length: count }, (_, wordIndex) => ({ wordIndex, mode }))
  return shuffle(cards, random)
}

/**
 * 先按词序走学习，再检测。
 * 默写和听写都开时，先整组默写（打乱），再整组听写（再打乱）。
 */
export function buildSpellCards(
  words: SpellWord[],
  random: () => number = Math.random
): SpellCard[] {
  const modes = words.map(word => spellModesForScore(word.score ?? 0))
  const learn: SpellCard[] = []
  for (let i = 0; i < words.length; i++) {
    for (let m = 0; m < modes[i].length; m++) {
      const mode = modes[i][m]
      if (mode === 'follow' || mode === 'self') learn.push({ wordIndex: i, mode })
    }
  }
  const recall: SpellCard[] = []
  const dictation: SpellCard[] = []
  for (let i = 0; i < words.length; i++) {
    if (modes[i].indexOf('recall') >= 0) recall.push({ wordIndex: i, mode: 'recall' })
    if (modes[i].indexOf('dictation') >= 0) dictation.push({ wordIndex: i, mode: 'dictation' })
  }
  return learn.concat(shuffle(recall, random), shuffle(dictation, random))
}
