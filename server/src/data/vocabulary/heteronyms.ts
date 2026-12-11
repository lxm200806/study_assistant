import fs from 'node:fs'
import path from 'node:path'
import { ENGLISH_RUNTIME } from '../paths'
import type { DisplayCase } from './display'

export interface HeteronymExample {
  en: string
  zh?: string
  role?: 'basic' | 'exam' | 'sense'
}

export interface HeteronymSense {
  word: string
  senseKey: string
  senseLabel: string
  meaning: string
  englishMeaning: string
  phonetic?: string
  /** 词图图鉴里该义项复用的图片 id；空则回退到拼写对应图片。 */
  atlasId?: string
  /** 展示规则；专有名词义项用 title，品牌可用 display 显式覆盖。 */
  displayCase?: DisplayCase
  display?: string
  /** 专有名词/语义类别，如 month、country、brand。 */
  wordClass?: string
  topic?: string
  contentType?: string
  cefr?: string
  examples: HeteronymExample[]
}

const HETERONYMS_FILE = path.join(ENGLISH_RUNTIME, 'heteronyms.json')

let cache: Map<string, HeteronymSense> | null = null

/** 同形异义/专有名词义项注册表。key = word#senseKey。 */
export function loadHeteronyms(): Map<string, HeteronymSense> {
  if (cache) return cache
  const raw = JSON.parse(fs.readFileSync(HETERONYMS_FILE, 'utf8')) as Record<string, HeteronymSense>
  cache = new Map(Object.entries(raw))
  return cache
}

export function lookupHeteronymSense(word: string, senseKey?: string | null): HeteronymSense | undefined {
  const key = String(senseKey || '').trim()
  if (!key) return undefined
  return loadHeteronyms().get(`${word.trim().toLowerCase()}#${key}`)
}

/**
 * 词条身份用的 senseKey：只有注册表登记的强异义项才拆分身份。
 * KEW 等旧 senseKey（如 fly#v、watch#v）只是选义提示，与默认义项同义，
 * 继续归入默认词条，避免同一含义生成两张卡、学习进度被拆开。
 */
export function identitySenseKey(word: string, senseKey?: string | null): string {
  const key = String(senseKey || '').trim()
  if (!key) return ''
  return lookupHeteronymSense(word, key) ? key : ''
}

export function splitWordRef(ref: string): { word: string; senseKey: string } {
  const raw = ref.trim()
  const index = raw.lastIndexOf('#')
  if (index <= 0) return { word: raw.toLowerCase(), senseKey: '' }
  return {
    word: raw.slice(0, index).trim().toLowerCase(),
    senseKey: raw.slice(index + 1).trim()
  }
}

export function wordRef(word: string, senseKey?: string): string {
  return senseKey ? `${word}#${senseKey}` : word
}
