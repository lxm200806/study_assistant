import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { bookContentId, vocabularyContentId } from '../src/utils/content-id'

/**
 * 一次性迁移：把 Vocabulary / Book 的随机 UUID 改为确定性 UUID v5。
 *
 * 默认只做 dry-run；必须显式 --apply 才会写数据库。
 * 执行前务必先备份数据库。
 *
 * 用法：
 *   cd server
 *   npm run content:id-migrate                 # dry-run
 *   npm run content:id-migrate -- --apply      # 真正执行
 *
 * 依赖：
 *   - 现有外键带 ON UPDATE CASCADE（当前 Prisma 迁移均如此）；
 *   - BookStudyProgress.practicedWordIds 会单独按映射表重写；
 *   - 不删除任何 Vocabulary / Book 行，只改 id。
 */

interface VocabularyRow {
  id: string
  word: string
  senseKey: string
}

interface BookRow {
  id: string
  code: string
}

function usage(): string {
  return `
内容 ID 确定性迁移

用法：
  npm run content:id-migrate [-- --apply]

默认 dry-run，不修改数据库。--apply 前请先备份。
`.trim()
}

function hasFlag(argv: string[], flag: string): boolean {
  return argv.includes(flag)
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  if (hasFlag(argv, '--help') || hasFlag(argv, '-h')) {
    console.log(usage())
    return
  }
  const apply = hasFlag(argv, '--apply')
  const prisma = new PrismaClient()

  try {
    const vocab = await prisma.$queryRawUnsafe<VocabularyRow[]>(
      'SELECT id, word, sense_key AS "senseKey" FROM zy_cf_vocabulary ORDER BY word, sense_key ASC'
    )
    const books = await prisma.$queryRawUnsafe<BookRow[]>(
      'SELECT id, code FROM zy_cf_book ORDER BY code ASC'
    )

    const vocabularyMap = vocab.map(row => ({
      oldId: row.id,
      newId: vocabularyContentId(row.word, row.senseKey),
      word: row.senseKey ? `${row.word}#${row.senseKey}` : row.word
    }))
    const bookMap = books.map(row => ({
      oldId: row.id,
      newId: bookContentId(row.code),
      code: row.code
    }))
    const changeCount = vocabularyMap.filter(item => item.oldId !== item.newId).length
    const bookChangeCount = bookMap.filter(item => item.oldId !== item.newId).length

    const newWordIds = new Set<string>()
    for (const item of vocabularyMap) {
      if (newWordIds.has(item.newId)) {
        throw new Error(`word 新 ID 冲突：${item.word} → ${item.newId}（拒绝执行）`)
      }
      newWordIds.add(item.newId)
    }
    const newBookIds = new Set<string>()
    for (const item of bookMap) {
      if (newBookIds.has(item.newId)) {
        throw new Error(`book 新 ID 冲突：${item.code} → ${item.newId}（拒绝执行）`)
      }
      newBookIds.add(item.newId)
    }

    const oldById = new Map(vocab.map(row => [row.id, row.word]))
    for (const item of vocabularyMap) {
      const conflict = oldById.get(item.newId)
      if (conflict != null && conflict !== item.word) {
        throw new Error(
          `word 新 ID 与现有其他词冲突：${item.word}（${item.newId} 已属于 ${conflict}）`
        )
      }
    }
    const bookOldById = new Map(books.map(row => [row.id, row.code]))
    for (const item of bookMap) {
      const conflict = bookOldById.get(item.newId)
      if (conflict != null && conflict !== item.code) {
        throw new Error(
          `book 新 ID 与现有其他书冲突：${item.code}（${item.newId} 已属于 ${conflict}）`
        )
      }
    }

    const unknownArrayIds = await prisma.$queryRawUnsafe<{ unknown: number }[]>(`
      SELECT count(*)::int AS unknown
      FROM (
        SELECT DISTINCT unnest(practiced_word_ids) AS word_id
        FROM zy_usr_book_study_progress
      ) ids
      LEFT JOIN zy_cf_vocabulary v ON v.id = ids.word_id
      WHERE v.id IS NULL
    `)
    const unknown = unknownArrayIds[0]?.unknown ?? 0
    if (unknown > 0) {
      throw new Error(
        `BookStudyProgress 有 ${unknown} 个未知 wordId，请先用 content:id-preflight 处理后再迁移`
      )
    }

    console.log(
      `Vocabulary ${vocab.length} 个，需改 ${changeCount}；Book ${books.length} 本，需改 ${bookChangeCount}。`
    )
    for (const item of vocabularyMap.filter(item => item.oldId !== item.newId).slice(0, 5)) {
      console.log(`  ${item.word}: ${item.oldId} → ${item.newId}`)
    }
    for (const item of bookMap.filter(item => item.oldId !== item.newId).slice(0, 3)) {
      console.log(`  ${item.code}: ${item.oldId} → ${item.newId}`)
    }

    if (!apply) {
      console.log('dry-run 完成，未修改数据库。备份后加 --apply 执行。')
      return
    }

    if (changeCount === 0 && bookChangeCount === 0) {
      console.log('内容 ID 已经是确定性 ID，无需迁移。')
      return
    }

    await prisma.$transaction(
      async tx => {
        await tx.$executeRawUnsafe(`
          CREATE TEMP TABLE vocab_id_map (
            old_id text PRIMARY KEY,
            new_id text NOT NULL,
            word text NOT NULL
          ) ON COMMIT DROP
        `)
        await tx.$executeRawUnsafe(`
          CREATE TEMP TABLE book_id_map (
            old_id text PRIMARY KEY,
            new_id text NOT NULL,
            code text NOT NULL
          ) ON COMMIT DROP
        `)

        const vocabPayload = JSON.stringify(
          vocabularyMap.map(item => ({
            old_id: item.oldId,
            new_id: item.newId,
            word: item.word
          }))
        )
        await tx.$executeRawUnsafe(
          `INSERT INTO vocab_id_map(old_id, new_id, word)
           SELECT old_id, new_id, word
           FROM json_to_recordset($1::json) AS x(old_id text, new_id text, word text)`,
          vocabPayload
        )

        const bookPayload = JSON.stringify(
          bookMap.map(item => ({
            old_id: item.oldId,
            new_id: item.newId,
            code: item.code
          }))
        )
        await tx.$executeRawUnsafe(
          `INSERT INTO book_id_map(old_id, new_id, code)
           SELECT old_id, new_id, code
           FROM json_to_recordset($1::json) AS x(old_id text, new_id text, code text)`,
          bookPayload
        )

        // 数组字段不是外键，先单独映射，保留原有顺序。
        await tx.$executeRawUnsafe(`
          UPDATE zy_usr_book_study_progress p
          SET practiced_word_ids = ARRAY(
            SELECT COALESCE(m.new_id, t.word_id)
            FROM unnest(p.practiced_word_ids) WITH ORDINALITY AS t(word_id, ord)
            LEFT JOIN vocab_id_map m ON m.old_id = t.word_id
            ORDER BY t.ord
          )
        `)

        // 父表 ID 更新；现有外键为 ON UPDATE CASCADE，子表会跟随更新。
        await tx.$executeRawUnsafe(`
          UPDATE zy_cf_vocabulary v
          SET id = m.new_id
          FROM vocab_id_map m
          WHERE v.id = m.old_id
        `)
        await tx.$executeRawUnsafe(`
          UPDATE zy_cf_book b
          SET id = m.new_id
          FROM book_id_map m
          WHERE b.id = m.old_id
        `)

        const orphanChecks = [
          ['zy_usr_vocabulary_stat', 'zy_cf_vocabulary', 'word_id'],
          ['zy_log_training_record', 'zy_cf_vocabulary', 'word_id'],
          ['zy_log_daily_word_review', 'zy_cf_vocabulary', 'word_id'],
          ['zy_usr_typing_mode_stat', 'zy_cf_vocabulary', 'word_id'],
          ['zy_usr_learner_word_mark', 'zy_cf_vocabulary', 'word_id'],
          ['zy_cf_book_vocabulary', 'zy_cf_vocabulary', 'word_id'],
          ['zy_cf_book_vocabulary', 'zy_cf_book', 'book_id'],
          ['zy_usr_book_study_progress', 'zy_cf_book', 'book_id'],
          ['zy_usr_user_book_unlock', 'zy_cf_book', 'book_id']
        ] as const
        for (const [child, parent, column] of orphanChecks) {
          const rows = await tx.$queryRawUnsafe<{ count: number }[]>(`
            SELECT count(*)::int AS count
            FROM "${child}" c
            LEFT JOIN "${parent}" p ON p.id = c."${column}"
            WHERE p.id IS NULL
          `)
          const count = rows[0]?.count ?? 0
          if (count > 0) {
            throw new Error(`${child}.${column} 有 ${count} 条孤儿引用，事务回滚`)
          }
        }

        const arrayOrphans = await tx.$queryRawUnsafe<{ count: number }[]>(`
          SELECT count(*)::int AS count
          FROM (
            SELECT DISTINCT unnest(practiced_word_ids) AS word_id
            FROM zy_usr_book_study_progress
          ) ids
          LEFT JOIN zy_cf_vocabulary v ON v.id = ids.word_id
          WHERE v.id IS NULL
        `)
        if ((arrayOrphans[0]?.count ?? 0) > 0) {
          throw new Error('BookStudyProgress 数组映射后仍有未知 wordId，事务回滚')
        }
      },
      { maxWait: 30_000, timeout: 180_000 }
    )

    // 事务外复核所有内容 ID。
    const afterVocab = await prisma.$queryRawUnsafe<VocabularyRow[]>(
      'SELECT id, word, sense_key AS "senseKey" FROM zy_cf_vocabulary'
    )
    const afterBooks = await prisma.$queryRawUnsafe<BookRow[]>('SELECT id, code FROM zy_cf_book')
    const badVocab = afterVocab.filter(row => row.id !== vocabularyContentId(row.word, row.senseKey))
    const badBooks = afterBooks.filter(row => row.id !== bookContentId(row.code))
    if (badVocab.length || badBooks.length) {
      throw new Error(
        `迁移后仍有非确定性 ID：Vocabulary ${badVocab.length}，Book ${badBooks.length}`
      )
    }

    console.log('迁移完成：Vocabulary / Book 已全部切换为 UUID v5。')
    console.log(`复核：Vocabulary ${afterVocab.length}，Book ${afterBooks.length}。`)
  } finally {
    await prisma.$disconnect()
  }
}

main().catch(error => {
  console.error('[content:id-migrate]', (error as Error).message)
  process.exitCode = 1
})
