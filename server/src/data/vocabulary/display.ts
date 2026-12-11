import fs from 'node:fs'
import path from 'node:path'
import { ENGLISH_RUNTIME } from '../paths'
import { lookupHeteronymSense } from './heteronyms'

export type DisplayCase = 'title' | 'upper' | 'lower'

export interface DisplayRule {
  /** 显式展示词形；用于 YouTube、iPhone 这类规则无法生成的写法。 */
  display?: string
  displayCase?: DisplayCase
  /** 专有名词 / 语义类别：month | weekday | language | country | place | festival | brand | ... */
  wordClass?: string
}

export interface ResolvedDisplay {
  display: string
  wordClass: string
}

const PROPER_NOUNS_FILE = path.join(ENGLISH_RUNTIME, 'proper-nouns.json')

const TITLE_SMALL_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from',
  'in', 'into', 'nor', 'of', 'on', 'onto', 'or', 'over',
  'per', 'the', 'to', 'up', 'via', 'with'
])

let properNounCache: Map<string, DisplayRule> | null = null

/** 默认义项就是专有名词的词；强异义项请放在 heteronyms.json。 */
export function loadProperNouns(): Map<string, DisplayRule> {
  if (properNounCache) return properNounCache
  const raw = JSON.parse(fs.readFileSync(PROPER_NOUNS_FILE, 'utf8')) as Record<string, DisplayRule>
  properNounCache = new Map(
    Object.entries(raw).map(([word, rule]) => [word.trim().toLowerCase(), rule])
  )
  return properNounCache
}

function capitalizePart(part: string): string {
  return part.replace(/[a-z]/, char => char.toUpperCase())
}

/**
 * 英文标题式大写：每个实词首字母大写，虚词在词中保持小写。
 * 例：the great wall → The Great Wall；mother's day → Mother's Day。
 */
export function titleCase(text: string): string {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return words
    .map((word, index) => {
      const bare = word.replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, '')
      if (index > 0 && index < words.length - 1 && TITLE_SMALL_WORDS.has(bare)) {
        return word.toLowerCase()
      }
      return word.split('-').map(capitalizePart).join('-')
    })
    .join(' ')
}

function buildDisplay(word: string, rule?: DisplayRule): string {
  if (!rule) return ''
  if (rule.display?.trim()) return rule.display.trim()
  const lower = word.trim().toLowerCase()
  if (rule.displayCase === 'title') return titleCase(lower)
  if (rule.displayCase === 'upper') return lower.toUpperCase()
  if (rule.displayCase === 'lower') return lower
  return ''
}

/** 只解析义项对应的展示规则；供审计/测试复用。 */
export function resolveDisplayRule(word: string, senseKey?: string | null): DisplayRule | undefined {
  const normalized = word.trim().toLowerCase()
  const key = String(senseKey || '').trim()
  if (key) return lookupHeteronymSense(normalized, key)
  return loadProperNouns().get(normalized)
}

/**
 * 解析一个 (word, senseKey) 的展示词形和类别。
 * 强异义项以 heteronyms.json 为准；默认义项查 proper-nouns.json。
 * 没有规则时返回空串，由前端回退到原始小写词形。
 */
export function resolveWordDisplay(word: string, senseKey?: string | null): ResolvedDisplay {
  const normalized = word.trim().toLowerCase()
  const rule = resolveDisplayRule(normalized, senseKey)
  return {
    display: buildDisplay(normalized, rule),
    wordClass: rule?.wordClass?.trim() || ''
  }
}
