import fs from 'node:fs'
import path from 'node:path'
import { ENGLISH_BOOKS_RUNTIME, ENGLISH_RUNTIME } from '../../src/data/paths'
import {
  bookManifestPath,
  bookRelativePath,
  bookTestUnitsSourcePath,
  classifyBookCode,
  listBookSourceFiles,
  type BookManifest,
  type BookManifestEntry
} from '../../src/data/vocabulary/book-layout'
import { VOCABULARY_BOOK_CODES } from '../../src/data/vocabulary'
import type { BookPlanUnit } from '../../src/data/vocabulary/types'
import { curriculumToSlimWords, type CurriculumBook } from './curriculum'

const RUNTIME_BOOKS_README = `# 英文运行时词书（自动生成）

本目录由 \`cd server && npm run cishu:build\` 自动生成，禁止手工修改。
人工维护源在 \`server/data/build/english/books/\`，目录分类与这里一一对应。

- K12：\`k12/<版本>/<code>.json\`，版本为 \`pep\`、\`jt\`、\`jj\`
- 原版/拓展课程：\`series/<套系>/<code>.json\`
- 考试：\`exam/<套系>/<code>.json\`
- 高频词：\`graded/kew/<code>.json\`
- 知语主题词书：\`zhiyu/<code>.json\`
- \`manifest.json\`：全部词书的 code、分类、相对路径和词数索引

词书只保存单元规划、学习顺序和选义提示，不保存词义、音标或例句。
这些语义信息由服务端从 \`runtime/english/senses/\` 按词查询。
`

function fileSafeRm(target: string): void {
  const resolvedTarget = path.resolve(target)
  const resolvedRuntime = path.resolve(ENGLISH_RUNTIME)
  if (path.dirname(resolvedTarget) !== resolvedRuntime || path.basename(resolvedTarget) !== 'books') {
    throw new Error('拒绝清理非 runtime/english/books 目录: ' + resolvedTarget)
  }
  fs.rmSync(resolvedTarget, { recursive: true, force: true })
}

function normalizeUnits(raw: unknown, code: string): BookPlanUnit[] {
  if (!Array.isArray(raw)) throw new Error(code + ': 缺少 units 数组')
  return raw.map((item, index) => {
    const value = item as Record<string, unknown>
    const words = Array.isArray(value.words) ? value.words.map(word => String(word).trim()).filter(Boolean) : []
    if (!words.length) throw new Error(code + ': 第 ' + (index + 1) + ' 个单元没有词')
    const unit: BookPlanUnit = {
      id: String(value.id || 'u' + (index + 1)),
      title: String(value.title || value.id || 'Unit ' + (index + 1)),
      words
    }
    if (typeof value.theme === 'string' && value.theme.trim()) unit.theme = value.theme.trim()
    return unit
  })
}

function readTestUnits(code: string): BookPlanUnit[] {
  const file = bookTestUnitsSourcePath(code)
  if (!fs.existsSync(file)) return []
  const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as { units?: unknown }
  return normalizeUnits(raw.units, code + '-test')
}

export interface BuildBooksResult {
  books: number
  words: number
  units: number
  manifestPath: string
}

export function buildRuntimeBooks(): BuildBooksResult {
  const sourceFiles = listBookSourceFiles()
  const sourceByCode = new Map<string, (typeof sourceFiles)[number]>()
  for (const source of sourceFiles) {
    if (!source.classification) {
      throw new Error('词书源不在规定的分类目录中: ' + source.relativePath)
    }
    if (sourceByCode.has(source.code)) {
      throw new Error('词书 code 重复: ' + source.code)
    }
    sourceByCode.set(source.code, source)
  }

  const registered = new Set<string>(VOCABULARY_BOOK_CODES)
  for (const code of sourceByCode.keys()) {
    if (!registered.has(code)) throw new Error('词书源未注册到 VOCABULARY_BOOK_CODES: ' + code)
  }

  const manifest: BookManifest = { schema: 1, generatedBy: 'npm run cishu:build', books: [] }
  const outputs = new Map<string, Record<string, unknown>>()
  let totalWords = 0
  let totalUnits = 0

  for (const code of VOCABULARY_BOOK_CODES) {
    const sourceEntry = sourceByCode.get(code)
    if (!sourceEntry) throw new Error('缺少词书维护源: ' + bookRelativePath(code))
    const expectedPath = bookRelativePath(code)
    if (sourceEntry.relativePath !== expectedPath) {
      throw new Error(
        '词书目录分类错误: ' + sourceEntry.relativePath + '，应为 ' + expectedPath
      )
    }
    const classification = classifyBookCode(code)
    if (!classification) throw new Error('无法分类词书: ' + code)

    const source = JSON.parse(fs.readFileSync(sourceEntry.filePath, 'utf-8')) as CurriculumBook
    if (source.code !== code) throw new Error(sourceEntry.relativePath + ': code 与文件名不一致')
    const units = normalizeUnits(source.units, code)
    const words = curriculumToSlimWords({ ...source, units })
    const forbidden = words.find(word =>
      ['meaning', 'englishMeaning', 'phonetic', 'phoneticUk', 'phoneticUs', 'exampleSentence', 'examples', 'topic', 'cefr', 'contentType']
        .some(key => (word as unknown as Record<string, unknown>)[key] != null)
    )
    if (forbidden) throw new Error(code + ': 运行时词书不得保存词义字段: ' + forbidden.word)

    const book: Record<string, unknown> = {
      code,
      name: source.name,
      description: source.description || '',
      level: source.level || '',
      type: classification.type,
      ...(classification.group ? { group: classification.group } : {}),
      targetWordCount: source.targetWordCount || words.length,
      wordCount: words.length,
      ...(source.source ? { source: source.source } : {}),
      units,
      words: words.map(word => {
        const row: Record<string, unknown> = { word: word.word }
        if (word.tags?.length) row.tags = word.tags
        if (word.senseKey) row.senseKey = word.senseKey
        if (word.senseLabel) row.senseLabel = word.senseLabel
        return row
      })
    }
    if (code === 'zhiyu-a1') {
      const testUnits = readTestUnits(code)
      if (testUnits.length) book.testUnits = testUnits
    }

    outputs.set(expectedPath, book)
    totalWords += words.length
    totalUnits += units.length
    const entry: BookManifestEntry = {
      code,
      type: classification.type,
      group: classification.group,
      path: expectedPath,
      wordCount: words.length,
      unitCount: units.length
    }
    manifest.books.push(entry)
  }

  const stage = path.join(ENGLISH_RUNTIME, '.books-stage-' + process.pid + '-' + Date.now())
  fs.mkdirSync(stage, { recursive: true })
  try {
    for (const [relativePath, book] of outputs) {
      const target = path.join(stage, ...relativePath.split('/'))
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, JSON.stringify(book) + '\n')
    }
    fs.writeFileSync(bookManifestPath(stage), JSON.stringify(manifest, null, 2) + '\n')
    fs.writeFileSync(path.join(stage, 'README.md'), RUNTIME_BOOKS_README)
    fileSafeRm(ENGLISH_BOOKS_RUNTIME)
    fs.renameSync(stage, ENGLISH_BOOKS_RUNTIME)
  } catch (error) {
    fs.rmSync(stage, { recursive: true, force: true })
    throw error
  }

  return {
    books: manifest.books.length,
    words: totalWords,
    units: totalUnits,
    manifestPath: bookManifestPath()
  }
}

function main(): void {
  const result = buildRuntimeBooks()
  console.log('词书源:', listBookSourceFiles().length, '本')
  console.log('运行时:', result.books, '本 /', result.units, '单元 /', result.words, '词')
  console.log('索引:', result.manifestPath)
  console.log('说明: runtime/english/books 由构建生成，请勿手工修改。')
}

if (require.main === module) {
  main()
}
