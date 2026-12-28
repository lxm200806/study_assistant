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
  /** 这一局分数变化 */
  gain: number
  dueInDays: number | null
}

export interface WordScoreSnapshot {
  score: number
  todayScore: number
  dueInDays?: number | null
  /** 开局时的分数；没读到则不显示变化 */
  previous?: number
}

export interface WordScoreRow {
  wordId: string
  score: number
  todayScore: number
  dueInDays?: number | null
  recognizeDueInDays?: number | null
  writeDueInDays?: number | null
}

/** 把接口返回的词分数组装成按 wordId 索引的 Map。 */
export function scoreSnapshotsById(
  rows: WordScoreRow[],
  before: Map<string, number> | null = null,
  /** 成绩单只说这次练的那一项什么时候再见 */
  lane: 'recognize' | 'write' = 'recognize'
): Map<string, WordScoreSnapshot> {
  const map = new Map<string, WordScoreSnapshot>()
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    map.set(row.wordId, {
      score: row.score,
      todayScore: row.todayScore,
      dueInDays: (lane === 'write' ? row.writeDueInDays : row.recognizeDueInDays) ?? null,
      previous: before == null ? undefined : (before.get(row.wordId) ?? 0)
    })
  }
  return map
}

/** 下次什么时候再见；dueText 是已经到期时的说法。 */
export function nextSeenText(days: number | null | undefined, dueText = '今天还要练'): string {
  if (days == null) return ''
  if (days <= 0) return dueText
  if (days === 1) return '明天再见'
  return `${days} 天后再见`
}

export function gainText(gain: number): string {
  if (gain > 0) return `+${gain}`
  return gain < 0 ? `−${-gain}` : ''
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
    todayScore: score?.todayScore ?? 0,
    gain: score?.previous == null ? 0 : score.score - score.previous,
    dueInDays: score?.dueInDays ?? null
  }
}
