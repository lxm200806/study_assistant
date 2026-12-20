import fs from 'node:fs'
import path from 'node:path'
import { ENGLISH_RUNTIME } from '../paths'

export interface CurriculumUnit {
  id: string
  title: string
  theme?: string
  words: string[]
}

interface CurriculumUnitsFile {
  code?: string
  units?: CurriculumUnit[]
  books?: Array<{ code?: string; units?: CurriculumUnit[] }>
}

/**
 * 词书单元表（运行时数据，随 Docker 镜像发布）：
 *   server/data/runtime/english/units/<code>.json
 * 离线脚本（scripts/vocabulary-import/curriculum.ts）也读写这个目录。
 */
export const UNITS_DIR = path.join(ENGLISH_RUNTIME, 'units')

export function unitsPath(code: string): string {
  return path.join(UNITS_DIR, `${code}.json`)
}

function parseUnitsFile(file: string, code: string): CurriculumUnit[] {
  const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as CurriculumUnitsFile
  if (Array.isArray(raw.books)) {
    const hit = raw.books.find(book => book.code === code) || raw.books[0]
    return hit?.units || []
  }
  return raw.units || []
}

const unitsCache = new Map<string, CurriculumUnit[]>()

/**
 * 读取词书单元（单元顺序 / 单元词表）。
 * 服务端接口与单元模式组卷共用；没有单元表时返回空数组，不抛错、不编造单元。
 */
export function loadCurriculumUnits(code: string): CurriculumUnit[] {
  const cached = unitsCache.get(code)
  if (cached) return cached
  let units: CurriculumUnit[] = []
  try {
    units = parseUnitsFile(unitsPath(code), code)
    if (code === 'zhiyu-a1') {
      const testFile = path.join(UNITS_DIR, 'zhiyu-a1-test.json')
      if (fs.existsSync(testFile)) {
        const extra = parseUnitsFile(testFile, code)
        if (extra.length > 0) units = [...extra, ...units]
      }
    }
  } catch {
    units = []
  }
  unitsCache.set(code, units)
  return units
}
