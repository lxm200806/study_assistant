import { randomUUID } from 'node:crypto'
import { Prisma, type DailyWordReview, type TypingModeStat, type VocabularyStat } from '@prisma/client'
import type { TypingMarkFlags } from './typing-logic'
import type { WordScoreCacheData } from './word-score-logic'

type Tx = Prisma.TransactionClient
type StatDates = 'lastPractice' | 'lastReview' | 'due'
type StatJson<T> = Omit<T, StatDates> & Record<StatDates, string | null>
type DailyDates = 'settledAt' | 'scoreSettledAt' | 'createdAt' | 'updatedAt'
type DailyJson = Omit<DailyWordReview, DailyDates> & {
  settledAt: string | null; scoreSettledAt: string | null; createdAt: string; updatedAt: string
}
type SnapshotJson = {
  stats: StatJson<VocabularyStat>[] | null
  typingStats: StatJson<TypingModeStat>[] | null
  dailyRows: DailyJson[] | null
}

// Prisma 的 PostgreSQL DateTime 是 UTC timestamp without time zone；JSON 中没有 Z。
const utc = (value: string) => new Date(`${value}Z`)
const utcOrNull = (value: string | null) => (value ? utc(value) : null)

const statColumns = Prisma.sql`
  learner_id AS "learnerId", word_id AS "wordId", practice_count AS "practiceCount",
  correct_count AS "correctCount", last_practice AS "lastPractice", score,
  score_successes AS "scoreSuccesses", wrong_streak AS "wrongStreak", wrong_streak_high AS "wrongStreakHigh",
  due, stability, difficulty, reps, lapses, fsrs_state AS "fsrsState", last_review AS "lastReview",
  retrievability, recent_lapse AS "recentLapse", learning_steps AS "learningSteps", scheduled_days AS "scheduledDays"`

const dailyColumns = Prisma.sql`
  learner_id AS "learnerId", word_id AS "wordId", skill, date, attempts, correct_count AS "correctCount",
  first_try_correct AS "firstTryCorrect", last_correct AS "lastCorrect", was_review AS "wasReview",
  mode_stats AS "modeStats", settled_at AS "settledAt", daily_score AS "dailyScore",
  score_settled_at AS "scoreSettledAt", created_at AS "createdAt", updated_at AS "updatedAt"`

/** 单语句、同一可串行化快照；分开聚合，避免四技能 × 四模式 × 日行的笛卡尔积。 */
function snapshotColumns(key: Prisma.Sql, dates: Prisma.Sql) {
  return Prisma.sql`
    (SELECT json_agg(s ORDER BY s."wordId", s.type) FROM (SELECT type, ${statColumns} FROM zy_usr_vocabulary_stat WHERE ${key}) s) AS stats,
    (SELECT json_agg(t ORDER BY t."wordId", t.mode) FROM (SELECT mode, ${statColumns} FROM zy_usr_typing_mode_stat WHERE ${key}) t) AS "typingStats",
    (SELECT json_agg(d ORDER BY d.date, d."createdAt", d."wordId", d.skill) FROM (
      SELECT ${dailyColumns} FROM zy_log_daily_word_review WHERE ${key} AND ${dates}
    ) d) AS "dailyRows"`
}

function restoreSnapshot(row: SnapshotJson) {
  const dates = (s: StatJson<VocabularyStat> | StatJson<TypingModeStat>) => ({
    lastPractice: utcOrNull(s.lastPractice), lastReview: utcOrNull(s.lastReview), due: utcOrNull(s.due)
  })
  return {
    stats: (row.stats ?? []).map((s): VocabularyStat => ({ ...s, ...dates(s) })),
    typingStats: (row.typingStats ?? []).map((s): TypingModeStat => ({ ...s, ...dates(s) })),
    dailyRows: (row.dailyRows ?? []).map((d): DailyWordReview => ({
      ...d,
      settledAt: utcOrNull(d.settledAt), scoreSettledAt: utcOrNull(d.scoreSettledAt),
      createdAt: utc(d.createdAt), updatedAt: utc(d.updatedAt)
    }))
  }
}

export async function loadAnswerSnapshot(tx: Tx, learnerId: string, wordId: string, date: string, typing: boolean) {
  const key = Prisma.sql`learner_id = ${learnerId} AND word_id = ${wordId}`
  const mark = typing ? Prisma.sql`(
    SELECT json_build_object('favorite', favorite, 'skipMastered', skip_mastered,
      'inWrongBook', in_wrong_book, 'wrongStreak', wrong_streak, 'wrongSource', wrong_source)
    FROM zy_usr_learner_word_mark WHERE ${key}
  )` : Prisma.sql`NULL::json`
  const [row] = await tx.$queryRaw<Array<SnapshotJson & { mark: TypingMarkFlags | null }>>(Prisma.sql`
    SELECT ${snapshotColumns(key, Prisma.sql`date = ${date}`)}, ${mark} AS mark
    ${typing ? Prisma.sql`FROM zy_cf_vocabulary WHERE id = ${wordId}` : Prisma.empty}
  `)
  if (!row) throw new Error('WORD_NOT_FOUND')
  const { stats, typingStats, dailyRows } = restoreSnapshot(row)
  return { stats, typingStats, todayRows: dailyRows, mark: row.mark }
}

/** 绝对计数来自本事务快照；并发修改由 Serializable 中止并重读，不能脱离事务调用。 */
export async function saveAnswerSnapshot(tx: Tx, daily: DailyWordReview, score: WordScoreCacheData, recordTraining: boolean) {
  const { learnerId, wordId, skill } = daily
  const history = !recordTraining ? Prisma.empty : Prisma.sql`, history AS (
    INSERT INTO zy_log_training_record (id, learner_id, word_id, type, is_correct)
    VALUES (${randomUUID()}, ${learnerId}, ${wordId}, ${skill}, ${daily.lastCorrect})
  )`
  await tx.$executeRaw(Prisma.sql`
    WITH daily AS (
      INSERT INTO zy_log_daily_word_review
        (learner_id, word_id, skill, date, attempts, correct_count, first_try_correct, last_correct,
         was_review, daily_score, mode_stats, score_settled_at, updated_at)
      VALUES (${learnerId}, ${wordId}, ${skill}, ${daily.date}, ${daily.attempts}, ${daily.correctCount},
        ${daily.firstTryCorrect}, ${daily.lastCorrect}, ${daily.wasReview}, ${daily.dailyScore},
        ${JSON.stringify(daily.modeStats)}::jsonb, ${daily.scoreSettledAt}, ${daily.updatedAt})
      ON CONFLICT (learner_id, word_id, skill, date) DO UPDATE SET
        attempts = EXCLUDED.attempts, correct_count = EXCLUDED.correct_count,
        last_correct = EXCLUDED.last_correct, daily_score = EXCLUDED.daily_score, mode_stats = EXCLUDED.mode_stats,
        score_settled_at = EXCLUDED.score_settled_at, updated_at = EXCLUDED.updated_at
    ) ${history}
    INSERT INTO zy_usr_word_score
      (learner_id, word_id, score, recognize_score, write_score, typing_score, today_score, today_date, practiced, updated_at)
    VALUES (${learnerId}, ${wordId}, ${score.score}, ${score.recognizeScore}, ${score.writeScore},
      ${score.typingScore}, ${score.todayScore}, ${score.todayDate}, ${score.practiced}, ${daily.updatedAt})
    ON CONFLICT (learner_id, word_id) DO UPDATE SET
      score = EXCLUDED.score, recognize_score = EXCLUDED.recognize_score, write_score = EXCLUDED.write_score,
      typing_score = EXCLUDED.typing_score, today_score = EXCLUDED.today_score, today_date = EXCLUDED.today_date,
      practiced = EXCLUDED.practiced, updated_at = EXCLUDED.updated_at
  `)
}

/**
 * 一条语句读出待结算行所在词的全部状态：命中词的技能、拼读统计，以及命中日期和今天的日行。
 * extra 用于把同一事务的其它预读并进来。
 */
export async function loadSettlementSnapshot<E extends object = object>(
  tx: Tx, learnerId: string, pending: Prisma.Sql, today: string, extra: Prisma.Sql = Prisma.empty
) {
  const key = Prisma.sql`learner_id = ${learnerId} AND word_id = ANY(ARRAY(SELECT DISTINCT word_id FROM pending))`
  const dates = Prisma.sql`date = ANY(ARRAY(SELECT DISTINCT date FROM pending UNION SELECT ${today}::text))`
  const [row] = await tx.$queryRaw<Array<SnapshotJson & E>>(Prisma.sql`
    WITH pending AS MATERIALIZED (
      SELECT word_id, date FROM zy_log_daily_word_review WHERE learner_id = ${learnerId} AND ${pending}
    )
    SELECT ${snapshotColumns(key, dates)} ${extra}
  `)
  return { ...restoreSnapshot(row), extra: row as E }
}

export const anyWord = (wordIds: string[]) =>
  Prisma.sql`word_id = ANY(ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(wordIds)}::jsonb)))`

export interface SettlementWrites {
  stats: VocabularyStat[]
  typingStats: TypingModeStat[]
  dailyRows: DailyWordReview[]
  scores: Array<WordScoreCacheData & { wordId: string }>
}

const STAT_FIELDS: Array<[string, string, string]> = [
  ['practiceCount', 'practice_count', 'int'], ['correctCount', 'correct_count', 'int'],
  ['lastPractice', 'last_practice', 'timestamp'], ['score', 'score', 'int'],
  ['scoreSuccesses', 'score_successes', 'int'], ['wrongStreak', 'wrong_streak', 'int'],
  ['wrongStreakHigh', 'wrong_streak_high', 'boolean'], ['due', 'due', 'timestamp'],
  ['stability', 'stability', 'float8'], ['difficulty', 'difficulty', 'float8'], ['reps', 'reps', 'int'],
  ['lapses', 'lapses', 'int'], ['fsrsState', 'fsrs_state', 'text'], ['lastReview', 'last_review', 'timestamp'],
  ['retrievability', 'retrievability', 'float8'], ['recentLapse', 'recent_lapse', 'boolean'],
  ['learningSteps', 'learning_steps', 'int'], ['scheduledDays', 'scheduled_days', 'int']
]
const SCORE_FIELDS: Array<[string, string, string]> = [
  ['score', 'score', 'int'], ['recognizeScore', 'recognize_score', 'int'], ['writeScore', 'write_score', 'int'],
  ['typingScore', 'typing_score', 'int'], ['todayScore', 'today_score', 'int'],
  ['todayDate', 'today_date', 'text'], ['practiced', 'practiced', 'boolean']
]

/** 用一个 JSON 参数批量 upsert；列名全部来自本文件常量。 */
function upsertRows(
  table: string, key: string[], fields: Array<[string, string, string]>,
  learnerId: string, rows: object[], stamp?: Date
) {
  const cols = fields.map(f => f[1]).join(', ')
  const keys = key.join(', ')
  return Prisma.sql`
    INSERT INTO ${Prisma.raw(table)} (learner_id, word_id, ${Prisma.raw(key.map(k => `${k}, `).join('') + cols)}${Prisma.raw(stamp ? ', updated_at' : '')})
    SELECT ${learnerId}, x."wordId", ${Prisma.raw([...key, ...fields.map(f => f[0])].map(f => `x."${f}"`).join(', '))}${stamp ? Prisma.sql`, ${stamp}` : Prisma.empty}
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS x(${Prisma.raw(
      ['"wordId" text', ...key.map(k => `${k} text`), ...fields.map(([f, , t]) => `"${f}" ${t}`)].join(', ')
    )})
    ON CONFLICT (learner_id, word_id${Prisma.raw(keys ? `, ${keys}` : '')}) DO UPDATE SET
      ${Prisma.raw([...fields.map(f => f[1]), ...(stamp ? ['updated_at'] : [])].map(c => `${c} = EXCLUDED.${c}`).join(', '))}`
}

/** 结算的全部写入（及调用方附带的写入）合并为一条语句，缩短 Serializable 事务的重叠窗口。 */
export async function saveSettlementWrites(
  tx: Tx, learnerId: string, now: Date, writes: SettlementWrites | null, extra: Prisma.Sql[] = []
) {
  const parts = [...extra]
  if (writes?.stats.length) parts.push(upsertRows('zy_usr_vocabulary_stat', ['type'], STAT_FIELDS, learnerId, writes.stats))
  if (writes?.typingStats.length) parts.push(upsertRows('zy_usr_typing_mode_stat', ['mode'], STAT_FIELDS, learnerId, writes.typingStats))
  if (writes?.scores.length) parts.push(upsertRows('zy_usr_word_score', [], SCORE_FIELDS, learnerId, writes.scores, now))
  if (writes?.dailyRows.length) {
    const rows = writes.dailyRows.map(({ wordId, skill, date, settledAt, scoreSettledAt, modeStats }) =>
      ({ wordId, skill, date, settledAt, scoreSettledAt, modeStats }))
    parts.push(Prisma.sql`
      UPDATE zy_log_daily_word_review d SET settled_at = x."settledAt", score_settled_at = x."scoreSettledAt",
        mode_stats = x."modeStats", updated_at = ${new Date()}
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
        AS x("wordId" text, skill text, date text, "settledAt" timestamp, "scoreSettledAt" timestamp, "modeStats" jsonb)
      WHERE d.learner_id = ${learnerId} AND d.word_id = x."wordId" AND d.skill = x.skill AND d.date = x.date`)
  }
  if (!parts.length) return
  const last = parts.pop()!
  const ctes = parts.map((part, i) => Prisma.sql`${Prisma.raw(`w${i}`)} AS (${part})`)
  await tx.$executeRaw(ctes.length ? Prisma.sql`WITH ${Prisma.join(ctes)} ${last}` : last)
}
