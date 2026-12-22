#!/usr/bin/env ts-node
/**
 * 把 zhiyuwords.sqlite 的 words 表全部词条导入全局词典（senses/*.json），
 * 并给所有词条（含项目里已有词条）标记 kind: word | phrase。
 *
 * 已有词条的释义/音标/例句保持不变，只补 kind；SQLite 独有的词条用
 * new_tran / tran_memo / y_sentences 生成新义项。
 *
 * 用法（在 server/ 下）：
 *   npm run cidian:daoru-sqlite
 *   npm run cidian:daoru-sqlite -- --dry-run
 */
import fs from 'fs'
import path from 'path'
import { ENGLISH_BUILD, ENGLISH_DOWNLOADS } from '../../src/data/paths'
import {
  clearSensesCache,
  loadSourceSenses,
  saveGlobalSenses,
  type GlobalSense
} from '../../src/data/vocabulary/senses'
import { entryKindOf, isPhraseWord } from '../../src/utils/word-kind'
import { buildSenseFromSqlite, NON_HEADWORD_PHRASE_RE, type SqliteWordRow } from './sqlite-reference'

const SQLITE_CANDIDATES = [
  path.join(ENGLISH_BUILD, 'zhiyuwords.sqlite'),
  path.join(ENGLISH_DOWNLOADS, 'dictionary', 'zhiyuwords.sqlite')
]

type Stats = {
  existing: number
  sqliteRows: number
  sqliteUnique: number
  added: number
  addedWords: number
  addedPhrases: number
  skippedNoMeaning: number
  total: number
}

function resolveSqlitePath(): string {
  const arg = process.argv.find(a => a.startsWith('--sqlite='))
  if (arg) {
    const file = path.resolve(arg.slice('--sqlite='.length))
    if (!fs.existsSync(file)) throw new Error(`找不到 SQLite 文件: ${file}`)
    return file
  }
  for (const candidate of SQLITE_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate
  }
  throw new Error(`找不到 zhiyuwords.sqlite: ${SQLITE_CANDIDATES.join(', ')}`)
}

function normalizeKey(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
}

function rowScore(row: SqliteWordRow, sense: GlobalSense): number {
  let score = 0
  if (String(row.new_tran ?? '').trim()) score += 4
  if (String(row.tran_memo ?? '').trim()) score += 2
  score += Math.min(4, sense.meanings.length)
  score += Math.min(2, sense.meanings[0]?.sentences.length ?? 0)
  if (sense.phonetic?.uk || sense.phonetic?.us || sense.phonetic?.g) score += 1
  return score
}

function main(): void {
  const dryRun = process.argv.includes('--dry-run')
  const sqlitePath = resolveSqlitePath()
  clearSensesCache()
  const senses = loadSourceSenses()
  const existing = Object.keys(senses).length
  const stats: Stats = {
    existing,
    sqliteRows: 0,
    sqliteUnique: 0,
    added: 0,
    addedWords: 0,
    addedPhrases: 0,
    skippedNoMeaning: 0,
    total: existing
  }

  // 1) 项目里已有词条全部补上 kind
  for (const key of Object.keys(senses)) {
    senses[key].kind = entryKindOf(key)
  }

  const { DatabaseSync } = require('node:sqlite') as {
    DatabaseSync: new (
      file: string,
      options?: { readOnly?: boolean }
    ) => {
      prepare(sql: string): { iterate(): Iterable<Record<string, unknown>> }
      close(): void
    }
  }
  const db = new DatabaseSync(sqlitePath, { readOnly: true })
  const seen = new Set<string>()
  const best = new Map<string, { sense: GlobalSense; score: number }>()

  try {
    const stmt = db.prepare(
      'SELECT wid, word, us, uk, tran_memo, new_tran, y_sentences FROM words'
    )
    for (const rawRow of stmt.iterate()) {
      stats.sqliteRows += 1
      const key = normalizeKey(rawRow.word)
      if (!key || seen.has(key)) continue
      // 参考库里混有描述性短语（如 the first month of the year），不是词头，不收录。
      if (NON_HEADWORD_PHRASE_RE.test(key)) continue
      seen.add(key)
      stats.sqliteUnique += 1
      // 已有词条：保持原释义，只补 kind。
      if (senses[key]) continue

      const row: SqliteWordRow = {
        wid: typeof rawRow.wid === 'number' ? rawRow.wid : undefined,
        word: String(rawRow.word ?? ''),
        us: rawRow.us == null ? null : String(rawRow.us),
        uk: rawRow.uk == null ? null : String(rawRow.uk),
        tran_memo: rawRow.tran_memo == null ? null : String(rawRow.tran_memo),
        new_tran: rawRow.new_tran == null ? null : String(rawRow.new_tran),
        y_sentences: rawRow.y_sentences == null ? null : String(rawRow.y_sentences)
      }
      const sense = buildSenseFromSqlite(row)
      if (!sense || !sense.meanings.length) {
        stats.skippedNoMeaning += 1
        continue
      }
      sense.kind = entryKindOf(key)
      const score = rowScore(row, sense)
      const prev = best.get(key)
      if (!prev || score > prev.score) best.set(key, { sense, score })
    }
  } finally {
    db.close()
  }

  for (const [key, item] of best) {
    senses[key] = item.sense
    stats.added += 1
    if (isPhraseWord(key)) stats.addedPhrases += 1
    else stats.addedWords += 1
  }
  stats.total = Object.keys(senses).length

  console.log(`参考库: ${sqlitePath}`)
  console.log(
    `已有词条 ${stats.existing}；SQLite 行 ${stats.sqliteRows}，去重 ${stats.sqliteUnique}；` +
      `新增 ${stats.added}（单词 ${stats.addedWords} / 短语 ${stats.addedPhrases}），` +
      `无释义跳过 ${stats.skippedNoMeaning}；导入后共 ${stats.total} 条`
  )
  if (dryRun) {
    console.log('干跑完成，未写入文件。')
    return
  }
  saveGlobalSenses(senses)
  console.log('已写入 senses/*.json（全部条目均带 kind: word | phrase）')
}

main()
