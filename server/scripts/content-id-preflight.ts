import 'dotenv/config'
import fs from 'node:fs'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
import { ENGLISH_ARTIFACTS } from '../src/data/paths'
import {
  CONTENT_ID_NAMESPACE,
  bookContentId,
  vocabularyContentId
} from '../src/utils/content-id'

/**
 * 确定性内容 ID 迁移的只读预检。
 *
 * 只执行 SELECT，不修改数据库；在本地生成 mapping 预览和统计报告。
 * 用于评估把 Vocabulary.id / Book.id 从随机 UUID 改为 UUID v5 的影响。
 *
 * 用法：
 *   cd server
 *   npm run content:id-preflight
 *   npm run content:id-preflight -- --out data/artifacts/english/migration-reports/dry-run --sample 50
 */

interface VocabularyRow {
  id: string
  word: string
  senseKey: string
}

interface BookRow {
  id: string
  code: string
  name: string
}

interface CountRow {
  table_name: string
  rows: number
}

interface ArrayStatsRow {
  rows: number
  elements: number
  empty_arrays: number
}

interface Options {
  outDir: string
  sample: number
}

const DEFAULT_SAMPLE = 20

function usage(): string {
  return `
确定性内容 ID 迁移预检（只读）

用法：
  npm run content:id-preflight -- [options]

选项：
  --out <dir>   报告目录；默认 data/artifacts/english/migration-reports/content-id-<时间戳>
  --sample <n>  控制台列出的样本数，默认 ${DEFAULT_SAMPLE}
  --help        显示帮助

说明：
  - 只执行 SELECT，不修改数据库。
  - 生成 vocabulary-map.preview.json / book-map.preview.json / summary.json。
  - Vocabulary 使用 word 原文，Book 使用 code 原文作为 UUID v5 的 key。
`.trim()
}

function optionValue(argv: string[], index: number): { value: string; next: number } {
  const arg = argv[index]
  const eq = arg.indexOf('=')
  if (eq >= 0) return { value: arg.slice(eq + 1), next: index }
  const value = argv[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`缺少参数值：${arg}`)
  return { value, next: index + 1 }
}

function parseArgs(argv: string[]): Options {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  let outDir = path.join(ENGLISH_ARTIFACTS, 'migration-reports', `content-id-${stamp}`)
  let sample = DEFAULT_SAMPLE

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      console.log(usage())
      process.exit(0)
    }
    const name = arg.split('=')[0]
    if (name === '--out') {
      const { value, next } = optionValue(argv, index)
      index = next
      outDir = path.resolve(value)
    } else if (name === '--sample') {
      const { value, next } = optionValue(argv, index)
      index = next
      const parsed = Number(value)
      if (!Number.isInteger(parsed) || parsed < 0) throw new Error(`非法 --sample：${value}`)
      sample = parsed
    } else {
      throw new Error(`未知参数：${arg}`)
    }
  }

  return { outDir, sample }
}

function databaseInfo(): Record<string, string> {
  const raw = process.env.DATABASE_URL
  if (!raw) throw new Error('缺少 DATABASE_URL')
  try {
    const url = new URL(raw)
    return {
      host: url.hostname,
      port: url.port || '5432',
      database: decodeURIComponent(url.pathname.replace(/^\//, '')),
      schema: url.searchParams.get('schema') || 'public'
    }
  } catch {
    return { host: 'unknown', port: 'unknown', database: 'unknown', schema: 'unknown' }
  }
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

function sample<T>(items: T[], count: number): T[] {
  if (count <= 0 || items.length === 0) return []
  return items.slice(0, count)
}

function writeJson(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`)
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  const info = databaseInfo()
  fs.mkdirSync(options.outDir, { recursive: true })

  const prisma = new PrismaClient()
  const startedAt = new Date().toISOString()

  try {
    console.log(
      `数据库：${info.host}:${info.port}/${info.database}（schema=${info.schema}）`
    )

    const vocab = await prisma.$queryRawUnsafe<VocabularyRow[]>(
      'SELECT id, word, sense_key AS "senseKey" FROM zy_cf_vocabulary ORDER BY word, sense_key ASC'
    )
    const books = await prisma.$queryRawUnsafe<BookRow[]>(
      'SELECT id, code, name FROM zy_cf_book ORDER BY code ASC'
    )
    const counts = await prisma.$queryRawUnsafe<CountRow[]>(`
      SELECT 'VocabularyStat' AS table_name, count(*)::int AS rows FROM zy_usr_vocabulary_stat
      UNION ALL SELECT 'TrainingRecord', count(*)::int FROM zy_log_training_record
      UNION ALL SELECT 'DailyWordReview', count(*)::int FROM zy_log_daily_word_review
      UNION ALL SELECT 'TypingModeStat', count(*)::int FROM zy_usr_typing_mode_stat
      UNION ALL SELECT 'LearnerWordMark', count(*)::int FROM zy_usr_learner_word_mark
      UNION ALL SELECT 'BookVocabulary', count(*)::int FROM zy_cf_book_vocabulary
      UNION ALL SELECT 'BookStudyProgress', count(*)::int FROM zy_usr_book_study_progress
      UNION ALL SELECT 'UserBookUnlock', count(*)::int FROM zy_usr_user_book_unlock
    `)
    const arrayStats = await prisma.$queryRawUnsafe<ArrayStatsRow[]>(`
      SELECT
        count(*)::int AS rows,
        COALESCE(sum(cardinality(practiced_word_ids)), 0)::int AS elements,
        count(*) FILTER (WHERE cardinality(practiced_word_ids) = 0)::int AS empty_arrays
      FROM zy_usr_book_study_progress
    `)
    const unknownArrayIds = await prisma.$queryRawUnsafe<{ unknown: number }[]>(`
      SELECT count(*)::int AS unknown
      FROM (
        SELECT DISTINCT unnest(practiced_word_ids) AS word_id
        FROM zy_usr_book_study_progress
      ) ids
      LEFT JOIN zy_cf_vocabulary v ON v.id = ids.word_id
      WHERE v.id IS NULL
    `)
    const duplicateArrayRows = await prisma.$queryRawUnsafe<{ rows: number }[]>(`
      SELECT count(*)::int AS rows
      FROM zy_usr_book_study_progress
      WHERE cardinality(practiced_word_ids) >
        cardinality(ARRAY(SELECT DISTINCT unnest(practiced_word_ids)))
    `)

    const displayWord = (row: VocabularyRow) =>
      row.senseKey ? `${row.word}#${row.senseKey}` : row.word
    const existingWordById = new Map(vocab.map(row => [row.id, displayWord(row)]))
    const existingCodeById = new Map(books.map(row => [row.id, row.code]))
    const vocabularyNewIdUsage = new Map<string, string>()
    const bookNewIdUsage = new Map<string, string>()
    const blockers: string[] = []
    const warnings: string[] = []

    const vocabularyMap = vocab.map(row => {
      const display = row.senseKey ? `${row.word}#${row.senseKey}` : row.word
      const newId = vocabularyContentId(row.word, row.senseKey)
      const previous = vocabularyNewIdUsage.get(newId)
      if (previous != null && previous !== display) {
        blockers.push(`word 哈希冲突：${previous} / ${display} → ${newId}`)
      }
      vocabularyNewIdUsage.set(newId, display)
      const conflicting = existingWordById.get(newId)
      if (conflicting != null && conflicting !== display) {
        blockers.push(
          `word 新 ID 与现有其他词冲突：${display} → ${newId}（已属于 ${conflicting}）`
        )
      }
      return {
        oldId: row.id,
        newId,
        word: row.word,
        senseKey: row.senseKey,
        changed: row.id !== newId
      }
    })

    const bookMap = books.map(row => {
      const newId = bookContentId(row.code)
      const previous = bookNewIdUsage.get(newId)
      if (previous != null && previous !== row.code) {
        blockers.push(`book 哈希冲突：${previous} / ${row.code} → ${newId}`)
      }
      bookNewIdUsage.set(newId, row.code)
      const conflicting = existingCodeById.get(newId)
      if (conflicting != null && conflicting !== row.code) {
        blockers.push(
          `book 新 ID 与现有其他书冲突：${row.code} → ${newId}（已属于 ${conflicting}）`
        )
      }
      return {
        oldId: row.id,
        newId,
        code: row.code,
        name: row.name,
        changed: row.id !== newId
      }
    })

    const nonUuidWords = vocab.filter(row => !isUuid(row.id))
    const nonUuidBooks = books.filter(row => !isUuid(row.id))
    const whitespaceWords = vocab.filter(
      row => row.word !== row.word.trim() || /\s{2,}/.test(row.word)
    )
    const caseGroups = new Map<string, string[]>()
    for (const row of vocab) {
      const key = row.word.trim().toLowerCase()
      const list = caseGroups.get(key) || []
      // 同一拼写的多个义项不是大小写变体，只有不同写法才算。
      if (!list.includes(row.word)) list.push(row.word)
      caseGroups.set(key, list)
    }
    const caseConflicts = [...caseGroups.entries()]
      .filter(([, words]) => words.length > 1)
      .map(([key, words]) => ({ key, words }))
    const codeWhitespace = books.filter(
      row => row.code !== row.code.trim() || /\s{2,}/.test(row.code)
    )
    const codeCaseGroups = new Map<string, string[]>()
    for (const row of books) {
      const key = row.code.trim().toLowerCase()
      const list = codeCaseGroups.get(key) || []
      list.push(row.code)
      codeCaseGroups.set(key, list)
    }
    const codeCaseConflicts = [...codeCaseGroups.entries()]
      .filter(([, codes]) => codes.length > 1)
      .map(([key, codes]) => ({ key, codes }))

    if (whitespaceWords.length) {
      warnings.push(`有 ${whitespaceWords.length} 个 word 存在首尾/连续空白`)
    }
    if (caseConflicts.length) {
      warnings.push(
        `有 ${caseConflicts.length} 组大小写变体；当前按 word 原文生成 ID，不会合并`
      )
    }
    if (codeWhitespace.length) warnings.push(`有 ${codeWhitespace.length} 个 book code 存在空白`)
    if (codeCaseConflicts.length) warnings.push(`有 ${codeCaseConflicts.length} 组 book code 大小写变体`)
    if (unknownArrayIds[0]?.unknown) {
      warnings.push(
        `BookStudyProgress.practicedWordIds 中有 ${unknownArrayIds[0].unknown} 个未知 wordId`
      )
    }
    if (duplicateArrayRows[0]?.rows) {
      warnings.push(
        `BookStudyProgress 有 ${duplicateArrayRows[0].rows} 行存在重复 wordId`
      )
    }
    if (nonUuidWords.length) warnings.push(`有 ${nonUuidWords.length} 个 Vocabulary.id 不是标准 UUID`)
    if (nonUuidBooks.length) warnings.push(`有 ${nonUuidBooks.length} 个 Book.id 不是标准 UUID`)

    const summary = {
      generatedAt: new Date().toISOString(),
      database: info,
      namespace: CONTENT_ID_NAMESPACE,
      readOnly: true,
      vocabulary: {
        total: vocab.length,
        changedId: vocabularyMap.filter(item => item.changed).length,
        alreadyDeterministic: vocabularyMap.filter(item => !item.changed).length,
        nonUuidIds: nonUuidWords.length,
        whitespaceIssues: whitespaceWords.length,
        caseConflictGroups: caseConflicts.length,
        caseConflictSamples: sample(caseConflicts, options.sample),
        whitespaceSamples: sample(whitespaceWords, options.sample),
        mapPreview: sample(vocabularyMap.filter(item => item.changed), options.sample)
      },
      book: {
        total: books.length,
        changedId: bookMap.filter(item => item.changed).length,
        alreadyDeterministic: bookMap.filter(item => !item.changed).length,
        nonUuidIds: nonUuidBooks.length,
        whitespaceIssues: codeWhitespace.length,
        caseConflictGroups: codeCaseConflicts.length,
        caseConflictSamples: sample(codeCaseConflicts, options.sample),
        mapPreview: sample(bookMap.filter(item => item.changed), options.sample)
      },
      references: Object.fromEntries(counts.map(row => [row.table_name, row.rows])),
      bookStudyProgress: {
        rows: arrayStats[0]?.rows ?? 0,
        practicedWordIdElements: arrayStats[0]?.elements ?? 0,
        emptyArrays: arrayStats[0]?.empty_arrays ?? 0,
        unknownWordIds: unknownArrayIds[0]?.unknown ?? 0,
        rowsWithDuplicateWordIds: duplicateArrayRows[0]?.rows ?? 0
      },
      blockers,
      warnings
    }

    writeJson(path.join(options.outDir, 'vocabulary-map.preview.json'), vocabularyMap)
    writeJson(path.join(options.outDir, 'book-map.preview.json'), bookMap)
    writeJson(path.join(options.outDir, 'summary.json'), summary)

    console.log(`Vocabulary：${vocab.length} 个，需改 ID ${summary.vocabulary.changedId}`)
    console.log(`Book：${books.length} 本，需改 ID ${summary.book.changedId}`)
    console.log(
      `BookStudyProgress：${summary.bookStudyProgress.rows} 行，` +
        `${summary.bookStudyProgress.practicedWordIdElements} 个 wordId，` +
        `未知 ${summary.bookStudyProgress.unknownWordIds}`
    )
    console.log(
      `引用：${Object.entries(summary.references)
        .map(([table, rows]) => `${table}=${rows}`)
        .join(', ')}`
    )
    if (warnings.length) {
      console.log('\n警告：')
      for (const warning of warnings) console.log(`  - ${warning}`)
    }
    if (blockers.length) {
      console.error('\n阻塞问题：')
      for (const blocker of blockers) console.error(`  - ${blocker}`)
      process.exitCode = 1
    } else {
      console.log('\n预检通过：未发现新 ID 冲突。')
    }
    console.log(`报告目录：${options.outDir}`)
    console.log(`开始时间：${startedAt}`)
  } finally {
    await prisma.$disconnect()
  }
}

main().catch(error => {
  console.error('[content-id-preflight]', (error as Error).message)
  process.exitCode = 1
})
