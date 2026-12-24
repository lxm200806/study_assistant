import type { Vocabulary } from '@/types/learning'
import { displayHeadword } from '@/utils/headword'

export interface RoundReportRow {
  id: string
  word: string
  meaning: string
  correct: boolean
  isNew: boolean
  score: number
  todayScore: number
}

export interface WordScoreSnapshot {
  score: number
  todayScore: number
}

export interface WordScoreRow {
  wordId: string
  score: number
  todayScore: number
}

/** 把接口返回的词分数组装成按 wordId 索引的 Map。 */
export function scoreSnapshotsById(rows: WordScoreRow[]): Map<string, WordScoreSnapshot> {
  const map = new Map<string, WordScoreSnapshot>()
  for (let i = 0; i < rows.length; i++) {
    map.set(rows[i].wordId, { score: rows[i].score, todayScore: rows[i].todayScore })
  }
  return map
}

/** 一组词的平均分（四舍五入）。 */
export function averageScore(
  rows: Array<Pick<RoundReportRow, 'score' | 'todayScore'>>,
  key: 'score' | 'todayScore'
): number {
  if (rows.length === 0) return 0
  let sum = 0
  for (let i = 0; i < rows.length; i++) sum += rows[i][key]
  return Math.round(sum / rows.length)
}

/** 组装成绩单行：词形、释义、对错、是否新学、分数（缺分数时按 0）。 */
export function buildRoundReportRow(
  word: Pick<Vocabulary, 'id' | 'word' | 'display' | 'meaning'>,
  score: WordScoreSnapshot | undefined,
  correct: boolean,
  isNew: boolean
): RoundReportRow {
  return {
    id: word.id,
    word: displayHeadword(word),
    meaning: word.meaning,
    correct,
    isNew,
    score: score?.score ?? 0,
    todayScore: score?.todayScore ?? 0
  }
}
