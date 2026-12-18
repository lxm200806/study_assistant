import cues from './test-unit-cues.json'
import phonics from './test-unit.json'

export interface TestWordPhonics {
  syllables: string[]
  sounds: string[]
  audio: boolean
}

interface TestLesson {
  audio: boolean
  words: Record<string, { syllables: string[]; sounds: string[] }>
}

const lessons = phonics as Record<string, TestLesson>

/** 测试单元 ut1/ut2/ut3。只有第 1 课带音节音频。 */
export function lookupTestPhonics(unitId: string, word: string | null | undefined): TestWordPhonics | null {
  const lesson = lessons[unitId]
  if (lesson == null) return null
  const key = (word || '').trim().toLowerCase()
  const row = lesson.words[key]
  if (row == null) return null
  return { syllables: row.syllables, sounds: row.sounds, audio: lesson.audio }
}

export function testUnitCues(word: string | null | undefined): number[] | null {
  const key = (word || '').trim().toLowerCase()
  const row = (cues as Record<string, number[]>)[key]
  return Array.isArray(row) ? row : null
}
