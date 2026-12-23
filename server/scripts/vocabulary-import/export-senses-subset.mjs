#!/usr/bin/env node
/**
 * 从 build/english/senses 生成结构完全对齐的 senses_export。
 *
 * - letters/、phonics/、README 等原样复制；
 * - words/、phrases/ 保留全部分片路径和 JSON 格式；
 * - 每个分片只保留 build/english/books 中实际引用的词条。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const SERVER_DIR = path.resolve(SCRIPT_DIR, '../..')
const REPO_ROOT = path.resolve(SERVER_DIR, '..')
const ENGLISH_BUILD_DIR = path.join(SERVER_DIR, 'data', 'build', 'english')
const SENSES_DIR = path.join(ENGLISH_BUILD_DIR, 'senses')
const BOOKS_DIR = path.join(ENGLISH_BUILD_DIR, 'books')
const EXPORT_DIR = path.join(ENGLISH_BUILD_DIR, 'senses_export')

function walkFiles(dir) {
  const files = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walkFiles(full))
    else if (entry.isFile()) files.push(full)
  }
  return files
}

function normalizeTerm(raw) {
  return String(raw ?? '')
    .split('#', 1)[0]
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
}

function loadReferencedTerms() {
  const refs = new Set()
  let books = 0
  for (const file of walkFiles(BOOKS_DIR)) {
    if (!file.endsWith('.json')) continue
    const book = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!book?.code) continue
    books += 1
    for (const unit of book.units || []) {
      for (const raw of unit.words || []) {
        const term = normalizeTerm(raw)
        if (term) refs.add(term)
      }
    }
  }
  return { refs, books }
}

function assertSafeTarget() {
  const parent = path.dirname(path.resolve(EXPORT_DIR))
  const base = path.basename(path.resolve(EXPORT_DIR))
  if (parent !== path.resolve(ENGLISH_BUILD_DIR) || base !== 'senses_export') {
    throw new Error(`拒绝写入非预期目标: ${EXPORT_DIR}`)
  }
}

function main() {
  if (!fs.existsSync(SENSES_DIR)) throw new Error(`找不到 senses: ${SENSES_DIR}`)
  if (!fs.existsSync(BOOKS_DIR)) throw new Error(`找不到 books: ${BOOKS_DIR}`)
  assertSafeTarget()
  const { refs, books } = loadReferencedTerms()
  fs.rmSync(EXPORT_DIR, { recursive: true, force: true })
  fs.mkdirSync(EXPORT_DIR, { recursive: true })

  const stats = {
    words: { shards: 0, nonempty: 0, entries: 0 },
    phrases: { shards: 0, nonempty: 0, entries: 0 },
    copied: 0
  }

  for (const sourceFile of walkFiles(SENSES_DIR)) {
    const relative = path.relative(SENSES_DIR, sourceFile).replace(/\\/g, '/')
    const targetFile = path.join(EXPORT_DIR, relative)
    fs.mkdirSync(path.dirname(targetFile), { recursive: true })
    const kind = relative.startsWith('words/') ? 'words' : relative.startsWith('phrases/') ? 'phrases' : null
    if (!kind || !relative.endsWith('.json')) {
      fs.copyFileSync(sourceFile, targetFile)
      stats.copied += 1
      continue
    }

    const source = JSON.parse(fs.readFileSync(sourceFile, 'utf8'))
    const filtered = {}
    for (const [key, value] of Object.entries(source)) {
      if (refs.has(normalizeTerm(key))) filtered[key] = value
    }
    fs.writeFileSync(targetFile, `${JSON.stringify(filtered, null, 2)}\n`)
    stats[kind].shards += 1
    stats[kind].entries += Object.keys(filtered).length
    if (Object.keys(filtered).length > 0) stats[kind].nonempty += 1
  }

  console.log(`引用词书 ${books} 本，唯一词条引用 ${refs.size} 个`)
  console.log(`words: ${stats.words.entries} 条，分片 ${stats.words.shards}（非空 ${stats.words.nonempty}）`)
  console.log(`phrases: ${stats.phrases.entries} 条，分片 ${stats.phrases.shards}（非空 ${stats.phrases.nonempty}）`)
  console.log(`其他文件原样复制 ${stats.copied} 个`)
  console.log(`输出 ${path.relative(REPO_ROOT, EXPORT_DIR)}`)
}

try {
  main()
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
