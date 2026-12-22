import fs from 'node:fs'
import path from 'node:path'
import { ENGLISH_BOOKS_BUILD, ENGLISH_BOOKS_RUNTIME } from '../paths'
import type { BookType } from './types'

export interface BookClassification {
  type: BookType
  group: string
}

export interface BookSourceFile {
  code: string
  relativePath: string
  filePath: string
  classification: BookClassification | null
}

export interface BookManifestEntry extends BookClassification {
  code: string
  path: string
  wordCount: number
  unitCount: number
}

export interface BookManifest {
  schema: 1
  generatedBy: string
  books: BookManifestEntry[]
}

const K12_GROUPS: Array<[prefix: string, group: string]> = [
  ['pep-', 'pep'],
  ['jt-', 'jt'],
  ['jj-', 'jj']
]

const SERIES_GROUPS: Array<[prefix: string, group: string]> = [
  ['xsw-', 'xsw'],
  ['re-', 'reading-explorer'],
  ['od-', 'oxford-discover'],
  ['pu-', 'power-up']
]

const EXAM_CODES = new Set(['zhongkao', 'gaokao', 'cet4', 'cet6'])

/**
 * 英文词书的目录分类。K12 按教材版本分目录，其余按内容类型和套系分目录。
 * 返回 null 表示不是已定义的词书 code。
 */
export function classifyBookCode(code: string): BookClassification | null {
  const value = String(code || '').trim().toLowerCase()
  if (!value) return null
  for (const [prefix, group] of K12_GROUPS) {
    if (value.startsWith(prefix)) return { type: 'k12', group }
  }
  for (const [prefix, group] of SERIES_GROUPS) {
    if (value.startsWith(prefix)) return { type: 'series', group }
  }
  if (value.startsWith('mse-')) return { type: 'exam', group: 'mse' }
  if (EXAM_CODES.has(value)) return { type: 'exam', group: 'cnexam' }
  if (value.startsWith('kew')) return { type: 'graded', group: 'kew' }
  if (value.startsWith('zhiyu-')) return { type: 'zhiyu', group: '' }
  return null
}

/** 相对 books 根目录的 POSIX 路径，例如 k12/pep/pep-g3a-2024.json。 */
export function bookRelativePath(code: string): string {
  const classification = classifyBookCode(code)
  if (!classification) throw new Error(`未定义词书分类: ${code}`)
  const parts: string[] = [classification.type]
  if (classification.group) parts.push(classification.group)
  parts.push(`${code}.json`)
  return parts.join('/')
}

export function bookSourcePath(code: string, root: string = ENGLISH_BOOKS_BUILD): string {
  return path.join(root, ...bookRelativePath(code).split('/'))
}

export function bookRuntimePath(code: string, root: string = ENGLISH_BOOKS_RUNTIME): string {
  return path.join(root, ...bookRelativePath(code).split('/'))
}

export function bookTestUnitsRelativePath(code: string): string {
  return `zhiyu/extras/${code}-test.json`
}

export function bookTestUnitsSourcePath(code: string): string {
  return path.join(ENGLISH_BOOKS_BUILD, ...bookTestUnitsRelativePath(code).split('/'))
}

export function bookManifestPath(root: string = ENGLISH_BOOKS_RUNTIME): string {
  return path.join(root, 'manifest.json')
}

function walkJsonFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'extras') walkJsonFiles(full, out)
      continue
    }
    if (entry.isFile() && entry.name.endsWith('.json')) out.push(full)
  }
  return out
}

export function listBookSourceFiles(dir: string = ENGLISH_BOOKS_BUILD): BookSourceFile[] {
  return walkJsonFiles(dir)
    .map(filePath => {
      const code = path.basename(filePath, '.json')
      const relativePath = path.relative(dir, filePath).split(path.sep).join('/')
      return { code, relativePath, filePath, classification: classifyBookCode(code) }
    })
    .sort((left, right) => left.relativePath.localeCompare(right.relativePath))
}
