import fs from 'node:fs'
import { bookRuntimePath } from './book-layout'

export interface CurriculumUnit {
  id: string
  title: string
  theme?: string
  words: string[]
}

interface CurriculumUnitsFile {
  code?: string
  units?: CurriculumUnit[]
  testUnits?: CurriculumUnit[]
  books?: Array<{ code?: string; units?: CurriculumUnit[] }>
}

/**
 * 运行时词书文件（随 Docker 镜像发布）：
 *   server/data/runtime/english/books/<类型>/<版本或套系>/<code>.json
 * 单元规划和学习词序都来自该自动生成的成品，不另设手工 units 目录。
 */
export function unitsPath(code: string): string {
  return bookRuntimePath(code)
}

function parseUnitsFile(file: string, code: string): CurriculumUnit[] {
  const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as CurriculumUnitsFile
  if (Array.isArray(raw.books)) {
    const hit = raw.books.find(book => book.code === code) || raw.books[0]
    return hit?.units || []
  }
  if (Array.isArray(raw.testUnits) && raw.testUnits.length) {
    return [...raw.testUnits, ...(raw.units || [])]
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
  } catch {
    units = []
  }
  unitsCache.set(code, units)
  return units
}
