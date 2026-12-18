import cues from './zhiyu-a1-u1-cues.json'

/** 知语主题词汇 A1 第 1 课。音节、音标按同一顺序对齐。 */
export interface WordPhonics {
  syllables: string[]
  sounds: string[]
  chunks: string[]
}

export const SYLLABLE_COLORS = ['#1d4ed8', '#c2410c', '#0f6e6a', '#7c3aed']

export const ZHIYU_A1_LESSON_1: Record<string, WordPhonics> = {
  healthy: { syllables: ['heal', 'thy'], sounds: ['hel', 'θi'], chunks: ['h', 'ea', 'l', 'th', 'y'] },
  hospital: { syllables: ['hos', 'pi', 'tal'], sounds: ['hɒs', 'pɪ', 'tl'], chunks: ['h', 'o', 's', 'p', 'i', 't', 'al'] },
  know: { syllables: ['know'], sounds: ['nəʊ'], chunks: ['kn', 'ow'] },
  exercise: { syllables: ['ex', 'er', 'cise'], sounds: ['ek', 'sə', 'saɪz'], chunks: ['e', 'x', 'er', 'c', 'i', 'se'] },
  idea: { syllables: ['i', 'de', 'a'], sounds: ['aɪ', 'dɪ', 'ə'], chunks: ['i', 'de', 'a'] },
  science: { syllables: ['sci', 'ence'], sounds: ['saɪ', 'əns'], chunks: ['sc', 'ie', 'n', 'ce'] },
  agree: { syllables: ['a', 'gree'], sounds: ['ə', 'ɡriː'], chunks: ['a', 'g', 'r', 'ee'] },
  air: { syllables: ['air'], sounds: ['eə'], chunks: ['air'] },
  doctor: { syllables: ['doc', 'tor'], sounds: ['dɒk', 'tə'], chunks: ['d', 'o', 'c', 't', 'or'] },
  think: { syllables: ['think'], sounds: ['θɪŋk'], chunks: ['th', 'i', 'n', 'k'] },
  believe: { syllables: ['be', 'lieve'], sounds: ['bɪ', 'liːv'], chunks: ['b', 'e', 'l', 'ie', 've'] },
  fact: { syllables: ['fact'], sounds: ['fækt'], chunks: ['f', 'a', 'c', 't'] },
  forget: { syllables: ['for', 'get'], sounds: ['fə', 'ɡet'], chunks: ['f', 'or', 'g', 'e', 't'] },
  remember: { syllables: ['re', 'mem', 'ber'], sounds: ['rɪ', 'mem', 'bə'], chunks: ['r', 'e', 'm', 'e', 'm', 'b', 'er'] },
  sleep: { syllables: ['sleep'], sounds: ['sliːp'], chunks: ['s', 'l', 'ee', 'p'] },
  tooth: { syllables: ['tooth'], sounds: ['tuːθ'], chunks: ['t', 'oo', 'th'] },
  understand: { syllables: ['un', 'der', 'stand'], sounds: ['ʌn', 'də', 'stænd'], chunks: ['u', 'n', 'd', 'er', 's', 't', 'a', 'n', 'd'] },
  toothbrush: { syllables: ['tooth', 'brush'], sounds: ['tuːθ', 'brʌʃ'], chunks: ['t', 'oo', 'th', 'b', 'r', 'u', 'sh'] },
  true: { syllables: ['true'], sounds: ['truː'], chunks: ['t', 'r', 'ue'] }
}

export function syllableColor(index: number): string {
  return SYLLABLE_COLORS[index % SYLLABLE_COLORS.length]
}

/** 每个词一条音频的时间点：前几项是各音节起点，最后一项是整词连读起点。 */
export function lesson1Cues(word: string | null | undefined): number[] | null {
  const key = (word || '').trim().toLowerCase()
  const row = (cues as Record<string, number[]>)[key]
  return Array.isArray(row) ? row : null
}

export function lookupLesson1Phonics(word: string | null | undefined): WordPhonics | null {
  const key = (word || '').trim().toLowerCase()
  if (key.length === 0) return null
  return ZHIYU_A1_LESSON_1[key] ?? null
}
