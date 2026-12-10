#!/usr/bin/env ts-node
/**
 * 把旧 senseKey 残留收编回默认义项。
 *
 * 新模型只有 heteronyms.json 登记的强异义项才拆身份；旧管线留在
 * Vocabulary.sense_key 上的选义标记（如 fly#v、watch#v）应当归入默认义项，
 * 否则同一含义会生成两张词卡，学习进度被拆开。
 *
 *   cd server
 *   npm run content:normalize-senses            # 只预览
 *   npm run content:normalize-senses -- --apply # 执行
 *
 * 兼容策略：
 *  - 旧库尚未产生默认行时，若旧行 ID 就是默认义项 ID，直接清空 sense_key；
 *  - 已同时存在默认行且旧行无学习记录时，把词书链接挪到默认行后删除旧行；
 *  - 旧行仍带学习记录时中止并报告，交给人工/后续迁移合并，绝不静默丢进度。
 */
import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { lookupHeteronymSense } from '../src/data/vocabulary/heteronyms'
import { vocabularyContentId } from '../src/utils/content-id'

const prisma = new PrismaClient()
const apply = process.argv.includes('--apply')

interface LegacyRow {
  id: string
  word: string
  senseKey: string
}

/** 学习记录引用；词书链接由 moveBookLinks 单独迁移，不算冲突。 */
async function countLearningReferences(wordId: string): Promise<number> {
  const [stats, trainings, daily, typing, marks, scores] = await Promise.all([
    prisma.vocabularyStat.count({ where: { wordId } }),
    prisma.trainingRecord.count({ where: { wordId } }),
    prisma.dailyWordReview.count({ where: { wordId } }),
    prisma.typingModeStat.count({ where: { wordId } }),
    prisma.learnerWordMark.count({ where: { wordId } }),
    prisma.wordScore.count({ where: { wordId } })
  ])
  const progress = await prisma.$queryRawUnsafe<{ rows: number }[]>(
    'SELECT count(*)::int AS rows FROM zy_usr_book_study_progress WHERE $1 = ANY(practiced_word_ids)',
    wordId
  )
  return stats + trainings + daily + typing + marks + scores + (progress[0]?.rows ?? 0)
}

async function moveBookLinks(fromId: string, toId: string): Promise<number> {
  const links = await prisma.bookVocabulary.findMany({ where: { wordId: fromId } })
  let moved = 0
  for (const link of links) {
    const existing = await prisma.bookVocabulary.findUnique({
      where: { bookId_wordId: { bookId: link.bookId, wordId: toId } }
    })
    if (existing) {
      if (apply) {
        await prisma.bookVocabulary.delete({
          where: { bookId_wordId: { bookId: link.bookId, wordId: fromId } }
        })
      }
    } else if (apply) {
      await prisma.bookVocabulary.update({
        where: { bookId_wordId: { bookId: link.bookId, wordId: fromId } },
        data: { wordId: toId }
      })
    }
    moved += 1
  }
  return moved
}

async function main(): Promise<void> {
  const rows = (await prisma.vocabulary.findMany({
    where: { senseKey: { not: '' } },
    select: { id: true, word: true, senseKey: true },
    orderBy: [{ word: 'asc' }, { senseKey: 'asc' }]
  })) as LegacyRow[]

  const registered = rows.filter(row => lookupHeteronymSense(row.word, row.senseKey))
  const legacy = rows.filter(row => !lookupHeteronymSense(row.word, row.senseKey))

  console.log(`模式：${apply ? 'APPLY（会写库）' : 'DRY-RUN（只读）'}`)
  console.log(`非默认义项行：${rows.length}，注册表义项：${registered.length}，旧 senseKey 残留：${legacy.length}`)
  for (const row of registered) {
    console.log(`  [保留] ${row.word}#${row.senseKey}`)
  }

  const manual: string[] = []
  let cleared = 0
  let deleted = 0
  let moved = 0

  for (const row of legacy) {
    const defaultRow = await prisma.vocabulary.findUnique({
      where: { word_senseKey: { word: row.word, senseKey: '' } },
      select: { id: true }
    })
    const canonicalId = vocabularyContentId(row.word)

    if (!defaultRow) {
      if (row.id === canonicalId) {
        console.log(`  [清空] ${row.word}#${row.senseKey}（ID 已是默认义项 ID，原地收编）`)
        if (apply) {
          await prisma.vocabulary.update({ where: { id: row.id }, data: { senseKey: '' } })
        }
        cleared += 1
      } else {
        manual.push(`${row.word}#${row.senseKey}：无默认行且 ID 不是默认 ID（${row.id}）`)
      }
      continue
    }

    const refs = await countLearningReferences(row.id)
    if (refs > 0) {
      manual.push(`${row.word}#${row.senseKey}：默认行已存在，但旧行仍有 ${refs} 条学习记录，需合并`)
      continue
    }

    const linkCount = await moveBookLinks(row.id, defaultRow.id)
    if (apply) {
      await prisma.vocabulary.delete({ where: { id: row.id } })
    }
    console.log(`  [合并] ${row.word}#${row.senseKey} → 默认义项（挪动词书链接 ${linkCount} 条）`)
    deleted += 1
    moved += linkCount
  }

  console.log(
    `\n结果：原地收编 ${cleared}，合并删除 ${deleted}（挪动链接 ${moved}）` +
      `${apply ? '' : '（未写库）'}`
  )
  if (manual.length) {
    console.error('\n需要人工处理：')
    for (const item of manual) console.error(`  - ${item}`)
    process.exitCode = 1
  }
}

main()
  .catch(error => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
