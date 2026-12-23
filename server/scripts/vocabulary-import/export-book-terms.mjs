#!/usr/bin/env node
/**
 * 汇总 build 层英文词书，导出纯文本单词表和词组表。
 *
 * 规则：
 * - 排除 zhiyu/ 下的知语主题词书及 extras；
 * - word#senseKey 只导出 word；
 * - 同一条目跨多本书只保留一次；
 * - 含空白的算词组，其余（含连字符、缩写点）算单词；
 * - 统一小写、合并多余空格并按字符顺序排序，一行一项。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const SERVER_DIR = path.resolve(SCRIPT_DIR, '../..')
const REPO_ROOT = path.resolve(SERVER_DIR, '..')
const BOOKS_DIR = path.join(SERVER_DIR, 'data', 'build', 'english', 'books')
const DEFAULT_OUT_DIR = path.join(SERVER_DIR, 'data', 'build', 'english', 'exports')

function parseArgs(argv) {
  const out = {}
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) continue
    if (arg.includes('=')) {
      const eq = arg.indexOf('=')
      out[arg.slice(2, eq)] = arg.slice(eq + 1)
    } else if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
      out[arg.slice(2)] = argv[++i]
    } else {
      out[arg.slice(2)] = true
    }
  }
  return out
}

const args = parseArgs(process.argv)
const outDir = path.resolve(String(args['out-dir'] || DEFAULT_OUT_DIR))

function walkJson(dir) {
  const files = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walkJson(full))
    else if (entry.isFile() && entry.name.endsWith('.json')) files.push(full)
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

function main() {
  if (!fs.existsSync(BOOKS_DIR)) throw new Error(`找不到词书目录: ${BOOKS_DIR}`)
  const words = new Set()
  const phrases = new Set()
  let bookCount = 0
  let tokenCount = 0

  for (const file of walkJson(BOOKS_DIR)) {
    const relative = path.relative(BOOKS_DIR, file).replace(/\\/g, '/')
    if (relative.startsWith('zhiyu/')) continue
    const book = JSON.parse(fs.readFileSync(file, 'utf8'))
    const code = String(book.code || '')
    if (!code || code.startsWith('zhiyu-')) continue
    bookCount += 1
    for (const unit of book.units || []) {
      for (const raw of unit.words || []) {
        const term = normalizeTerm(raw)
        if (!term) continue
        tokenCount += 1
        if (/\s/.test(term)) phrases.add(term)
        else words.add(term)
      }
    }
  }

  const sortedWords = [...words].sort()
  const sortedPhrases = [...phrases].sort()
  fs.mkdirSync(outDir, { recursive: true })
  const wordsFile = path.join(outDir, 'books-words.txt')
  const phrasesFile = path.join(outDir, 'books-phrases.txt')
  fs.writeFileSync(wordsFile, sortedWords.join('\n') + (sortedWords.length ? '\n' : ''))
  fs.writeFileSync(phrasesFile, sortedPhrases.join('\n') + (sortedPhrases.length ? '\n' : ''))

  console.log(`词书 ${bookCount} 本，词条收录 ${tokenCount} 次`)
  console.log(`单词 ${sortedWords.length} 个 -> ${path.relative(REPO_ROOT, wordsFile)}`)
  console.log(`词组 ${sortedPhrases.length} 个 -> ${path.relative(REPO_ROOT, phrasesFile)}`)
}

try {
  main()
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
