#!/usr/bin/env node
/**
 * 从 runtime 词书汇总实际使用到的音频与图片制作清单。
 *
 * 输出：
 * - runtime-words.txt：全部单字，做单词音频和图片候选；
 * - runtime-phrases.txt：全部词组，只需音频；
 * - runtime-sense-keys.txt：带 senseKey 的单字引用，用于区分同形不同义的图片。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const SERVER_DIR = path.resolve(SCRIPT_DIR, '../..')
const REPO_ROOT = path.resolve(SERVER_DIR, '..')
const BOOKS_DIR = path.join(SERVER_DIR, 'data', 'runtime', 'english', 'books')
const OUT_DIR = path.join(SERVER_DIR, 'data', 'build', 'english', 'exports')

function walkJson(dir) {
  const files = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walkJson(full))
    else if (entry.isFile() && entry.name.endsWith('.json') && entry.name !== 'manifest.json') files.push(full)
  }
  return files
}

function normalize(raw) {
  return String(raw ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
}

function main() {
  if (!fs.existsSync(BOOKS_DIR)) throw new Error(`找不到 runtime 词书: ${BOOKS_DIR}`)
  const words = new Set()
  const phrases = new Set()
  const senseKeys = new Set()
  let refs = 0
  const files = walkJson(BOOKS_DIR)
  for (const file of files) {
    const book = JSON.parse(fs.readFileSync(file, 'utf8'))
    for (const unit of book.units || []) {
      for (const rawRef of unit.words || []) {
        const ref = normalize(rawRef)
        if (!ref) continue
        refs += 1
        const [surface, senseKey] = ref.split('#', 2)
        if (senseKey) senseKeys.add(`${surface}#${senseKey}`)
        if (/\s/.test(surface)) phrases.add(surface)
        else words.add(surface)
      }
    }
  }

  fs.mkdirSync(OUT_DIR, { recursive: true })
  const outputs = [
    ['runtime-words.txt', [...words].sort()],
    ['runtime-phrases.txt', [...phrases].sort()],
    ['runtime-sense-keys.txt', [...senseKeys].sort()]
  ]
  for (const [name, rows] of outputs) {
    fs.writeFileSync(path.join(OUT_DIR, name), rows.join('\n') + (rows.length ? '\n' : ''))
    console.log(`${name}: ${rows.length} -> ${path.relative(REPO_ROOT, path.join(OUT_DIR, name))}`)
  }
  console.log(`runtime 词书 ${files.length} 本，匹配过程使用 ${refs} 次单词/词组引用`)
}

try {
  main()
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
