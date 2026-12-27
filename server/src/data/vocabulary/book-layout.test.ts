import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ENGLISH_BUILD, ENGLISH_RUNTIME } from '../paths'
import {
  bookManifestPath,
  bookRelativePath,
  bookRuntimePath,
  bookSourcePath,
  classifyBookCode,
  listBookSourceFiles,
  type BookManifest
} from './book-layout'
import { VOCABULARY_BOOK_CODES, loadBook } from './index'

describe('未归类的词书编码', () => {
  it('读不到 JSON 时返回 undefined，不抛错', () => {
    expect(loadBook('it-book-1')).toBeUndefined()
  })
})

const ALLOWED_WORD_KEYS = new Set(['word', 'tags', 'senseKey', 'senseLabel'])

describe('英文词书的 build/runtime 分层', () => {
  const manifest = JSON.parse(fs.readFileSync(bookManifestPath(), 'utf8')) as BookManifest

  it('每本注册词书都有确定的分类与镜像路径', () => {
    expect(manifest.books.map(book => book.code)).toEqual([...VOCABULARY_BOOK_CODES])
    expect(new Set(manifest.books.map(book => book.path)).size).toBe(manifest.books.length)
    for (const code of VOCABULARY_BOOK_CODES) {
      const classification = classifyBookCode(code)
      expect(classification, code).toBeTruthy()
      const relative = bookRelativePath(code)
      expect(relative.startsWith(classification!.type + '/'), code).toBe(true)
      if (classification!.type === 'k12') {
        expect(['pep', 'jt', 'jj']).toContain(classification!.group)
      }
      expect(fs.existsSync(bookSourcePath(code)), 'build: ' + code).toBe(true)
      expect(fs.existsSync(bookRuntimePath(code)), 'runtime: ' + code).toBe(true)
      const runtimeFile = path.relative(ENGLISH_RUNTIME + path.sep + 'books', bookRuntimePath(code))
      expect(runtimeFile.split(path.sep).join('/')).toBe(relative)
    }
  })

  it('build 只存单元规划，runtime 只存顺序并从词典取词义', () => {
    expect(fs.existsSync(path.join(ENGLISH_RUNTIME, 'units'))).toBe(false)
    const sourceFiles = listBookSourceFiles()
    expect(sourceFiles).toHaveLength(VOCABULARY_BOOK_CODES.length)
    for (const source of sourceFiles) {
      const plan = JSON.parse(fs.readFileSync(source.filePath, 'utf8')) as Record<string, unknown>
      expect(plan.words, source.code + ' build words').toBeUndefined()
      expect(Array.isArray(plan.units), source.code + ' units').toBe(true)
    }

    for (const entry of manifest.books) {
      const book = JSON.parse(fs.readFileSync(bookRuntimePath(entry.code), 'utf8')) as {
        type?: string
        group?: string
        wordCount?: number
        units?: Array<{ id: string; title: string; words: string[] }>
        words?: Array<Record<string, unknown>>
        testUnits?: Array<{ words: string[] }>
      }
      expect(book.type).toBe(entry.type)
      expect(book.group || '').toBe(entry.group)
      expect(book.units).toHaveLength(entry.unitCount)
      expect(book.wordCount).toBe(entry.wordCount)
      expect(book.words).toHaveLength(entry.wordCount)
      const plan = JSON.parse(fs.readFileSync(bookSourcePath(entry.code), 'utf8')) as {
        units: Array<{ id: string; title: string; theme?: string; words: string[] }>
      }
      expect(
        (book.units || []).map(unit => ({
          id: unit.id,
          title: unit.title,
          words: unit.words.map(word => String(word).trim())
        }))
      ).toEqual(
        plan.units.map(unit => ({ id: unit.id, title: unit.title, words: unit.words.map(word => String(word).trim()) }))
      )
      for (const word of book.words || []) {
        expect(Object.keys(word).every(key => ALLOWED_WORD_KEYS.has(key)), entry.code + ':' + String(word.word)).toBe(true)
      }
      for (const unit of [...(book.units || []), ...(book.testUnits || [])]) {
        expect(unit.words.every(word => typeof word === 'string' && word.length > 0), entry.code + ':' + unit.id).toBe(true)
      }
    }
  })

  it('词典伴随注册表同样从 build 同步到 runtime', () => {
    for (const name of ['heteronyms.json', 'proper-nouns.json']) {
      const source = JSON.parse(fs.readFileSync(path.join(ENGLISH_BUILD, name), 'utf8'))
      const runtime = JSON.parse(fs.readFileSync(path.join(ENGLISH_RUNTIME, name), 'utf8'))
      expect(runtime, name).toEqual(source)
    }
  })
})
