#!/usr/bin/env ts-node
/**
 * 生成「知语主题词汇」自研词书：把全局词典按 CEFR 分册、主题分单元（约 20 词/单元）。
 *
 * 频率信号：以 KEW 1200/4500/7200 高频词表和小学 PEP/精通、中高考、四六级、
 * 剑桥 MSE 词表的收录情况做代理排序（级别越基础 / 高频表越靠前，词越靠前）。
 *
 * 用法（在 server/ 下）：
 *   npm run zhiyu:build
 *   npm run zhiyu:build -- --dry-run
 *
 * 产物：
 *   data/build/english/units/zhiyu-{a1..c2}.json   单元顺序（权威）
 *   data/runtime/english/books/zhiyu-{a1..c2}.json 成品课表（同步数据库用）
 */
import fs from 'fs'
import path from 'path'
import { normalizeTopic } from '../../src/data/taxonomy'
import { loadGlobalSenses } from '../../src/data/vocabulary/senses'
import type { CefrLevel } from '../../src/data/vocabulary/types'
import { BOOKS_DIR } from './book-lexicon-paths'
import {
  bookJsonPath,
  curriculumToSlimWords,
  loadCurriculumBook,
  unitsPath,
  type CurriculumBook
} from './curriculum'
import {
  buildZhiyuVolumes,
  ZHIYU_LEVEL_LABELS,
  ZHIYU_LEVELS,
  type ZhiyuLevel,
  type ZhiyuWordInput
} from './zhiyu-layout'

const KEW_SERIES = ['kew1200', 'kew4500', 'kew7200'] as const

function normalizeWord(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ')
}

function gradeOf(code: string): number | null {
  const match = code.match(/-g([3-6])[ab]/)
  return match ? Number(match[1]) : null
}

function sourceRankOf(code: string): number {
  const grade = gradeOf(code)
  if (grade === 3) return 1
  if (grade === 4) return 2
  if (grade === 5 || grade === 6) return 4
  if (code === 'zhongkao') return 6
  if (code === 'gaokao') return 7
  if (code === 'cet4') return 8
  if (code === 'mse-ket') return 9
  if (code === 'mse-pet') return 10
  if (code === 'cet6') return 11
  // 其他已注册词书（如旧版 PEP/精通已按 grade 处理）
  return 12
}

function loadExistingBookWords(): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>()
  for (const file of fs.readdirSync(BOOKS_DIR)) {
    if (!file.endsWith('.json')) continue
    const code = file.slice(0, -'.json'.length)
    if (code.startsWith('zhiyu-')) continue
    const book = JSON.parse(fs.readFileSync(path.join(BOOKS_DIR, file), 'utf-8')) as {
      words?: Array<{ word?: string }>
    }
    const words = new Set<string>()
    for (const item of book.words || []) {
      const word = normalizeWord(item.word || '')
      if (word) words.add(word)
    }
    map.set(code, words)
  }
  return map
}

function loadKewSet(code: string): Set<string> {
  const book = loadCurriculumBook(code)
  return new Set(
    book.units.flatMap(unit => unit.words.map(word => normalizeWord(word))).filter(Boolean)
  )
}

function buildFrequencySignals() {
  const kew = {
    kew1200: loadKewSet('kew1200'),
    kew4500: loadKewSet('kew4500'),
    kew7200: loadKewSet('kew7200')
  }

  const bookWords = loadExistingBookWords()
  const sources: Array<{ rank: number; words: Set<string> }> = []
  for (const [code, words] of bookWords) {
    sources.push({ rank: sourceRankOf(code), words })
  }

  function frequencyRank(word: string): number {
    let rank = Number.POSITIVE_INFINITY
    if (kew.kew1200.has(word)) rank = Math.min(rank, 0)
    if (kew.kew4500.has(word)) rank = Math.min(rank, 3)
    if (kew.kew7200.has(word)) rank = Math.min(rank, 5)
    for (const source of sources) {
      if (source.words.has(word)) rank = Math.min(rank, source.rank)
    }
    return rank === Number.POSITIVE_INFINITY ? 13 : rank
  }

  function bookCount(word: string): number {
    let count = 0
    for (const wordSet of bookWords.values()) {
      if (wordSet.has(word)) count++
    }
    return count
  }

  return { frequencyRank, bookCount }
}

function loadZhiyuWords(): ZhiyuWordInput[] {
  const senses = loadGlobalSenses()
  const { frequencyRank, bookCount } = buildFrequencySignals()
  const byWord = new Map<string, ZhiyuWordInput>()
  let duplicates = 0
  let missingLevel = 0

  for (const [rawWord, sense] of Object.entries(senses)) {
    const word = normalizeWord(rawWord)
    if (!word) continue
    if (byWord.has(word)) {
      duplicates++
      continue
    }
    const level = sense.level as CefrLevel | undefined
    if (!level || !(ZHIYU_LEVELS as readonly string[]).includes(level)) {
      missingLevel++
      continue
    }
    byWord.set(word, {
      word,
      level: level as ZhiyuLevel,
      topic: normalizeTopic(sense.topic),
      frequencyRank: frequencyRank(word),
      bookCount: bookCount(word)
    })
  }

  if (duplicates) console.warn(`知语主题词汇：忽略 ${duplicates} 个归一化后重复的词条`)
  if (missingLevel) console.warn(`知语主题词汇：跳过 ${missingLevel} 个缺少有效 CEFR 级别的词条`)

  return [...byWord.values()]
}

function main() {
  const dryRun = process.argv.includes('--dry-run')
  console.log('知语主题词汇：读取全局词典与频率信号…')
  const words = loadZhiyuWords()
  if (!words.length) throw new Error('全局词典为空，无法生成知语主题词汇')

  const volumes = buildZhiyuVolumes(words)
  const planned = volumes.reduce((sum, volume) => sum + volume.wordCount, 0)
  if (planned !== words.length) {
    throw new Error(`词条分配不完整：${planned}/${words.length}`)
  }

  for (const volume of volumes) {
    const code = `zhiyu-${volume.level.toLowerCase()}`
    const name = `知语主题词汇 ${volume.level}`
    const description =
      `知语自研主题词书 · ${ZHIYU_LEVEL_LABELS[volume.level]}（CEFR ${volume.level}）` +
      ` · ${volume.topicCount} 个主题 · ${volume.units.length} 个单元 · ${volume.wordCount} 词`
    const curriculum: CurriculumBook = {
      code,
      name,
      description,
      level: volume.level,
      targetWordCount: volume.wordCount,
      source: 'global-senses',
      listSource: 'zhiyu-words',
      units: volume.units.map(unit => ({
        id: unit.id,
        title: unit.title,
        ...(unit.theme ? { theme: unit.theme } : {}),
        words: unit.words
      }))
    }

    const sizes = volume.units.map(unit => unit.words.length)
    const min = Math.min(...sizes)
    const max = Math.max(...sizes)
    console.log(
      `${code}: ${volume.wordCount} 词 / ${volume.topicCount} 主题 / ${volume.units.length} 单元 ` +
        `(每单元 ${min}–${max} 词)`
    )

    if (dryRun) continue

    fs.mkdirSync(path.dirname(unitsPath(code)), { recursive: true })
    fs.writeFileSync(unitsPath(code), `${JSON.stringify(curriculum, null, 2)}\n`)

    const slim = curriculumToSlimWords(curriculum)
    if (slim.length !== volume.wordCount) {
      throw new Error(`${code}: 成品词数 ${slim.length} 与规划 ${volume.wordCount} 不一致`)
    }
    const book = {
      code,
      name,
      description,
      level: volume.level,
      targetWordCount: volume.wordCount,
      wordCount: slim.length,
      source: curriculum.source,
      words: slim
    }
    fs.writeFileSync(bookJsonPath(code), `${JSON.stringify(book, null, 2)}\n`)

    for (const unit of volume.units) {
      if (!unit.words.length) throw new Error(`${code} ${unit.title}: 空单元`)
    }
  }

  console.log(dryRun ? '\n干跑完成，未写入文件。' : '\n生成完成。同步数据库：')
  if (!dryRun) {
    console.log(
      '  npm run tongbu:cishu -- --force ' + volumes.map(v => `zhiyu-${v.level.toLowerCase()}`).join(' ')
    )
  }
}

main()
