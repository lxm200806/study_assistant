#!/usr/bin/env ts-node
/**
 * 把词书里存在、但全局词典缺失的词补进 senses：
 * 1. 汇总所有 books/<code>.json 的词，找出 senses 缺口；
 * 2. 用 LLM 分类，剔除 OCR 碎片、字母表标题、残句等无效字符串；
 * 3. 对有效词条用 LLM 生成释义 / 音标 / 例句 / 主题 / 级别；
 * 4. 写回 senses 字母分片（status=llm）。
 *
 * 用法（在 server/ 下）：
 *   npm run cidian:bique                 # 只分类，输出报告（tmp/zhiyu-missing-classification.json）
 *   npm run cidian:bique -- --write      # 分类（或复用报告）+ LLM 补全并写入
 *   npm run cidian:bique -- --write --refresh   # 强制重新分类
 *   npm run cidian:bique -- --write --concurrency 5 --limit 20
 */
import fs from 'fs'
import path from 'path'
import dotenv from 'dotenv'
import { listBookSourceFiles } from '../../src/data/vocabulary/book-layout'
import {
  clearSensesCache,
  loadSourceSenses,
  normalizeSenseEntry,
  saveGlobalSenseShards,
  sensesFilePath,
  type GlobalSense
} from '../../src/data/vocabulary/senses'
import {
  assertLlmConfigured,
  chatJsonWithSystem,
  verifyOneWordWithLlm
} from './verify-lexicon-llm'

dotenv.config({ path: path.join(__dirname, '../../.env') })

const REPORT_DIR = path.join(__dirname, '../../tmp')
const REPORT_PATH = path.join(REPORT_DIR, 'zhiyu-missing-classification.json')

interface MissingWord {
  word: string
  book: string
}

interface ClassificationReport {
  generatedAt: string
  missingCount: number
  valid: MissingWord[]
  invalid: MissingWord[]
  unresolved: MissingWord[]
}

function normalizeWord(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ')
}

function collectBookWords(): Map<string, string> {
  const map = new Map<string, string>()
  for (const source of listBookSourceFiles()) {
    const code = source.code
    const book = JSON.parse(fs.readFileSync(source.filePath, 'utf-8')) as {
      units?: Array<{ words?: string[] }>
    }
    for (const unit of book.units || []) {
      for (const item of unit.words || []) {
        const word = normalizeWord(String(item).split('#')[0] || '')
        if (word && !map.has(word)) map.set(word, code)
      }
    }
  }
  return map
}

function levelFromBook(code: string): string {
  const match = code.match(/-g([3-6])[ab]/)
  const grade = match ? Number(match[1]) : 5
  if (grade <= 3) return 'A1'
  if (grade === 4) return 'A2'
  if (grade === 5) return 'A2'
  return 'B1'
}

function buildClassifierPrompt(): string {
  return [
    '你是中国小学英语词书的数据清洗助手。输入是一批来自教材词表的候选字符串，可能包含 PDF/OCR 解析残留。',
    '请判断每个字符串是否适合收录进面向中国学习者的英语词典。',
    '',
    '判为 invalid 的情况：',
    '1. 词碎片/词头词尾：ing, fl, fi, re, els, xi, isn, don, aren, owers, shing, hevi 等。',
    '2. 单词被空格拆开或重复：f irst irst, f loor loor, off ice, fl owers, fi shing, room room, t-shirt t。',
    '3. 字母表标题/栏目名：a after, b baby, c candy, d dad, e easy, f favourite, words in each unit, useful expressions, proverbs, seven tomorrows。',
    '4. 带等号或明显残缺的句子：t = are not rabbit, ll = we will party, m = i am france。',
    '5. 完整问句/陈述句/诗歌句子（不是固定短语）：is he young, what would you like to eat, i have maths, a week has seven days, east or west, home is best, can you do any kung fu。',
    '6. 单个字母或明显乱码：a a, s day, bds。',
    '',
    '判为 valid 的情况：',
    '- 单词、常用短语、专有名词、数字：play basketball, have a toothache, new york, twenty-two, sushi, mule, teachers, gave。',
    '- 固定课堂指令/短语：stand up, keep to the right, take turns, slow down, pay attention to, how about。',
    '- 简短名词短语：green beans, water bottle, comic book, traffic lights。',
    '',
    '只输出 JSON：{"valid":["原样字符串"],"invalid":["原样字符串"]}。',
    '两个数组必须覆盖全部候选，不漏、不重复、不加解释。'
  ].join('\n')
}

async function classify(
  candidates: MissingWord[],
  batchSize: number
): Promise<{ valid: MissingWord[]; invalid: MissingWord[]; unresolved: MissingWord[] }> {
  const valid: MissingWord[] = []
  const invalid: MissingWord[] = []
  const unresolved: MissingWord[] = []
  const byWord = new Map(candidates.map(item => [item.word, item]))

  for (let start = 0; start < candidates.length; start += batchSize) {
    const batch = candidates.slice(start, start + batchSize)
    process.stdout.write(
      `分类 ${start + 1}-${Math.min(start + batch.length, candidates.length)} / ${candidates.length} …\n`
    )
    try {
      const parsed = await chatJsonWithSystem(
        `候选列表（JSON）：\n${JSON.stringify(batch.map(item => item.word))}`,
        buildClassifierPrompt()
      )
      const validSet = new Set(
        (Array.isArray(parsed?.valid) ? parsed.valid : []).map((word: unknown) =>
          normalizeWord(String(word))
        )
      )
      const invalidSet = new Set(
        (Array.isArray(parsed?.invalid) ? parsed.invalid : []).map((word: unknown) =>
          normalizeWord(String(word))
        )
      )
      for (const item of batch) {
        if (validSet.has(item.word)) valid.push(item)
        else if (invalidSet.has(item.word)) invalid.push(item)
        else unresolved.push(item)
      }
    } catch (err) {
      console.error(`  分类批次失败：${err instanceof Error ? err.message : String(err)}`)
      unresolved.push(...batch)
    }
  }

  // 模型偶尔漏词：未分类项再逐条问一次，仍失败的按无效处理并留在 unresolved。
  if (unresolved.length) {
    process.stdout.write(`补分类 ${unresolved.length} 个漏词 …\n`)
    const retryQueue = [...unresolved]
    unresolved.length = 0
    for (const item of retryQueue) {
      const source = byWord.get(item.word)!
      try {
        const parsed = await chatJsonWithSystem(
          `候选列表（JSON）：\n${JSON.stringify([source.word])}`,
          buildClassifierPrompt()
        )
        const validList = (Array.isArray(parsed?.valid) ? parsed.valid : []).map((w: unknown) =>
          normalizeWord(String(w))
        )
        if (validList.includes(source.word)) valid.push(source)
        else invalid.push(source)
      } catch {
        unresolved.push(source)
      }
    }
  }

  return { valid, invalid, unresolved }
}

function writeReport(report: ClassificationReport) {
  fs.mkdirSync(REPORT_DIR, { recursive: true })
  fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`)
}

function readReport(): ClassificationReport | null {
  if (!fs.existsSync(REPORT_PATH)) return null
  try {
    return JSON.parse(fs.readFileSync(REPORT_PATH, 'utf-8')) as ClassificationReport
  } catch {
    return null
  }
}

function placeholderEntry(item: MissingWord): GlobalSense {
  return normalizeSenseEntry({
    meanings: [],
    topic: 'uncategorized',
    level: levelFromBook(item.book),
    status: 'pending',
    origin: `seed:${item.book}`
  })
}

async function mapPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>
) {
  const n = Math.max(1, Math.min(concurrency, items.length || 1))
  let cursor = 0
  async function run() {
    while (true) {
      const index = cursor
      cursor += 1
      if (index >= items.length) return
      await worker(items[index], index)
    }
  }
  await Promise.all(Array.from({ length: n }, () => run()))
}

async function enrichAndWrite(valid: MissingWord[], concurrency: number, limit: number) {
  clearSensesCache()
  const lexicon = loadSourceSenses()
  const targets = valid.filter(item => !lexicon[item.word]).slice(0, limit > 0 ? limit : undefined)
  const failures: Array<{ word: string; error: string }> = []
  const dirty = new Set<string>()
  let done = 0
  let added = 0

  function flush(force = false) {
    if (!dirty.size) return
    if (!force && dirty.size < 20) return
    saveGlobalSenseShards(lexicon, dirty)
    process.stdout.write(`  已写入 ${dirty.size} 条 → ${sensesFilePath()} 分片\n`)
    dirty.clear()
  }

  await mapPool(targets, concurrency, async item => {
    const result = await verifyOneWordWithLlm(item.word, placeholderEntry(item))
    done += 1
    if (result.ok && result.entry) {
      lexicon[item.word] = result.entry
      dirty.add(item.word)
      added += 1
    } else {
      failures.push({ word: item.word, error: result.error || '未知错误' })
    }
    if (done % 10 === 0 || done === targets.length) {
      process.stdout.write(`  进度 ${done}/${targets.length}（成功 ${added}，失败 ${failures.length}）\n`)
      flush()
    }
  })
  flush(true)

  return { added, failures, total: targets.length }
}

async function main() {
  const args = process.argv.slice(2)
  const write = args.includes('--write')
  const refresh = args.includes('--refresh')
  const concurrencyArg = args.indexOf('--concurrency')
  const limitArg = args.indexOf('--limit')
  const concurrency = concurrencyArg >= 0 ? Math.max(1, Number(args[concurrencyArg + 1]) || 5) : 5
  const limit = limitArg >= 0 ? Math.max(0, Number(args[limitArg + 1]) || 0) : 0

  clearSensesCache()
  const lexicon = loadSourceSenses()
  const bookWords = collectBookWords()
  const missing = [...bookWords.entries()]
    .filter(([word]) => !lexicon[word])
    .map(([word, book]) => ({ word, book }))

  console.log(`词书去重词 ${bookWords.size}，全局词典 ${Object.keys(lexicon).length}，缺失 ${missing.length}`)
  if (!missing.length) return

  let report = !refresh ? readReport() : null
  if (!report || report.missingCount !== missing.length) {
    assertLlmConfigured()
    const { valid, invalid, unresolved } = await classify(missing, 60)
    report = {
      generatedAt: new Date().toISOString(),
      missingCount: missing.length,
      valid,
      invalid,
      unresolved
    }
    writeReport(report)
    console.log(`分类完成：有效 ${valid.length}，无效 ${invalid.length}，未分类 ${unresolved.length}`)
    console.log(`报告：${REPORT_PATH}`)
    if (invalid.length) console.log(`无效词：${invalid.map(item => item.word).join(' | ')}`)
  } else {
    console.log(`复用分类报告：有效 ${report.valid.length}，无效 ${report.invalid.length}`)
  }

  if (!write) {
    console.log('未写入。检查报告后可执行：npm run cidian:bique -- --write')
    return
  }

  if (report.unresolved.length) {
    console.warn(`有 ${report.unresolved.length} 个词未分类，将跳过：`)
    console.warn(report.unresolved.map(item => item.word).join(' | '))
  }

  const result = await enrichAndWrite(report.valid, concurrency, limit)
  console.log(`\n补录完成：成功 ${result.added}/${result.total}，失败 ${result.failures.length}`)
  if (result.failures.length) {
    console.log('失败词（可重跑 --write 继续补）：')
    result.failures.slice(0, 50).forEach(item => console.log(`  - ${item.word}: ${item.error}`))
  }
  console.log('\n下一步：')
  console.log('  cd server && npm run zhiyu:build')
  console.log('  npm run tongbu:cishu -- --force zhiyu-a1 zhiyu-a2 zhiyu-b1 zhiyu-b2 zhiyu-c1 zhiyu-c2')
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
