/**
 * 知语主体单词：把全局词典按 CEFR 分册、按主题分单元。
 *
 * 纯函数，便于单测；build-zhiyu.ts 负责读取 senses/词书并落盘。
 *
 * 规则：
 * - 一个 CEFR 级别 = 一册；
 * - 一个主题 = 一个单元（约 20 词）；
 * - 主题词数 < 15 时并入「综合单元」，避免碎片单元；
 * - 主题词数 > 25 时按词频均分成多个连续单元；
 * - 词、主题都按高频优先排序。
 */
import { getTopicLabel, normalizeTopic } from '../../src/data/taxonomy'

export const ZHIYU_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const
export type ZhiyuLevel = (typeof ZHIYU_LEVELS)[number]

export const ZHIYU_LEVEL_LABELS: Record<ZhiyuLevel, string> = {
  A1: '入门',
  A2: '基础',
  B1: '进阶',
  B2: '中高级',
  C1: '高级',
  C2: '精通'
}

/** 单元目标词数；小主题合并、大主题拆分都围绕这个目标。 */
export const ZHIYU_UNIT_TARGET = 20
/** 主题词数达到该值就独立成单元，低于则并入综合单元。 */
export const ZHIYU_MIN_STANDALONE = 15
/** 普通单元词数上限；「吸收尾部」的合并单元允许略超。 */
export const ZHIYU_MAX_UNIT = 25
/** 综合单元最小词数，尽量避免 1–5 词的碎片单元。 */
export const ZHIYU_MIN_POOL_UNIT = 12

export const ZHIYU_TOPIC_LABEL_OVERRIDES: Record<string, string> = {
  uncategorized: '通用词汇'
}

export function zhiyuTopicLabel(topic: string): string {
  const normalized = normalizeTopic(topic)
  return ZHIYU_TOPIC_LABEL_OVERRIDES[normalized] || getTopicLabel(normalized)
}

export interface ZhiyuWordInput {
  word: string
  level: ZhiyuLevel
  topic: string
  /** 越小越高频（0 = KEW1200 / 小学三年级等最基础来源）。 */
  frequencyRank: number
  /** 收录该词的现有词书数量，作为同频次内的次要排序。 */
  bookCount: number
}

export interface ZhiyuUnitPlan {
  id: string
  title: string
  theme?: string
  words: string[]
}

export interface ZhiyuVolumePlan {
  level: ZhiyuLevel
  topicCount: number
  units: ZhiyuUnitPlan[]
  wordCount: number
}

interface TopicGroup {
  topic: string
  label: string
  words: ZhiyuWordInput[]
  score: number
}

interface Block {
  kind: 'theme' | 'misc'
  /** 主题/综合块的平均词频，越小越靠前。 */
  score: number
  labels: string[]
  topics: string[]
  words: ZhiyuWordInput[]
  units: Omit<ZhiyuUnitPlan, 'id'>[]
}

function compareText(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

/** 高频优先；同频次内优先被更多现有词书收录的词，最后按拼写兜底以保持确定性。 */
export function compareZhiyuWords(a: ZhiyuWordInput, b: ZhiyuWordInput): number {
  return (
    a.frequencyRank - b.frequencyRank ||
    b.bookCount - a.bookCount ||
    compareText(a.word, b.word)
  )
}

function groupTopics(words: ZhiyuWordInput[]): TopicGroup[] {
  const buckets = new Map<string, ZhiyuWordInput[]>()
  for (const word of words) {
    const list = buckets.get(word.topic)
    if (list) list.push(word)
    else buckets.set(word.topic, [word])
  }

  const groups: TopicGroup[] = []
  for (const [topic, list] of buckets) {
    list.sort(compareZhiyuWords)
    const score = list.reduce((sum, item) => sum + item.frequencyRank, 0) / list.length
    groups.push({ topic, label: zhiyuTopicLabel(topic), words: list, score })
  }

  return groups.sort(
    (a, b) =>
      a.score - b.score || b.words.length - a.words.length || compareText(a.topic, b.topic)
  )
}

function splitEven<T>(items: T[], count: number): T[][] {
  const chunks: T[][] = []
  let cursor = 0
  for (let index = 0; index < count; index++) {
    const size = Math.floor(items.length / count) + (index < items.length % count ? 1 : 0)
    chunks.push(items.slice(cursor, cursor + size))
    cursor += size
  }
  return chunks
}

/** 大主题均分成若干连续单元，单元词数尽量接近 20、不超过 25。 */
function planThemeUnits(topic: TopicGroup): Array<Omit<ZhiyuUnitPlan, 'id'>> {
  const { words, label, topic: id } = topic
  if (words.length <= ZHIYU_MAX_UNIT) {
    return [{ title: label, theme: id, words: words.map(item => item.word) }]
  }

  let count = Math.max(2, Math.round(words.length / ZHIYU_UNIT_TARGET))
  while (Math.ceil(words.length / count) > ZHIYU_MAX_UNIT) count++

  return splitEven(words, count).map((chunk, index) => ({
    title: `${label}（${index + 1}/${count}）`,
    theme: id,
    words: chunk.map(item => item.word)
  }))
}

function miscTitle(labels: string[]): string {
  if (labels.length === 1) return labels[0]
  const head = labels.slice(0, 3).join(' · ')
  const suffix = labels.length > 3 ? ` 等${labels.length}个主题` : ''
  return `综合单元 · ${head}${suffix}`
}

function buildMiscBlock(words: ZhiyuWordInput[]): Block {
  const sorted = [...words].sort(compareZhiyuWords)
  const topics: string[] = []
  for (const item of sorted) {
    if (!topics.includes(item.topic)) topics.push(item.topic)
  }
  const labels = topics.map(zhiyuTopicLabel)
  const score = sorted.reduce((sum, item) => sum + item.frequencyRank, 0) / sorted.length
  return {
    kind: 'misc',
    score,
    labels,
    topics,
    words: sorted,
    units: [
      {
        title: miscTitle(labels),
        theme: topics.length === 1 ? topics[0] : undefined,
        words: sorted.map(item => item.word)
      }
    ]
  }
}

/** 尾部综合单元过小时，与上一个综合单元的词合并后重新均分，避免碎片或超长单元。 */
function rebalanceTinyTail(blocks: Block[]): Block[] {
  const last = blocks[blocks.length - 1]
  if (!last || last.words.length >= ZHIYU_MIN_POOL_UNIT || blocks.length < 2) return blocks

  const prev = blocks[blocks.length - 2]
  const combined = [...prev.words, ...last.words].sort(compareZhiyuWords)
  if (combined.length <= ZHIYU_MAX_UNIT) {
    return [...blocks.slice(0, -2), buildMiscBlock(combined)]
  }

  let count = Math.max(2, Math.round(combined.length / ZHIYU_UNIT_TARGET))
  while (Math.ceil(combined.length / count) > ZHIYU_MAX_UNIT) count++

  return [...blocks.slice(0, -2), ...splitEven(combined, count).map(buildMiscBlock)]
}

/** 把小主题按主题频次顺序贪心打包成约 20 词的综合单元。 */
function packMinorTopics(topics: TopicGroup[]): Block[] {
  const blocks: Block[] = []
  let bucket: TopicGroup[] = []

  const flush = () => {
    if (!bucket.length) return
    blocks.push(buildMiscBlock(bucket.flatMap(topic => topic.words)))
    bucket = []
  }

  for (const next of topics) {
    if (bucket.length) {
      const total = bucket.reduce((sum, topic) => sum + topic.words.length, 0)
      const fits = total + next.words.length <= ZHIYU_MAX_UNIT
      if (total >= ZHIYU_UNIT_TARGET || !fits) flush()
    }

    bucket.push(next)
    const size = bucket.reduce((sum, topic) => sum + topic.words.length, 0)
    if (size >= ZHIYU_MAX_UNIT) flush()
  }
  flush()

  return rebalanceTinyTail(blocks)
}

function buildVolume(level: ZhiyuLevel, words: ZhiyuWordInput[]): ZhiyuVolumePlan {
  const topicGroups = groupTopics(words)
  const blocks: Block[] = []

  for (const topic of topicGroups) {
    if (topic.words.length < ZHIYU_MIN_STANDALONE) continue
    blocks.push({
      kind: 'theme',
      score: topic.score,
      labels: [topic.label],
      topics: [topic.topic],
      words: topic.words,
      units: planThemeUnits(topic)
    })
  }

  const minorTopics = topicGroups.filter(topic => topic.words.length < ZHIYU_MIN_STANDALONE)
  blocks.push(...packMinorTopics(minorTopics))

  blocks.sort(
    (a, b) =>
      a.score - b.score ||
      b.words.length - a.words.length ||
      compareText(a.units[0]?.title || '', b.units[0]?.title || '')
  )

  const units: ZhiyuUnitPlan[] = []
  let sequence = 0
  for (const block of blocks) {
    for (const unit of block.units) {
      sequence++
      units.push({ ...unit, id: `u${sequence}` })
    }
  }

  return { level, topicCount: topicGroups.length, units, wordCount: words.length }
}

/**
 * 生成 6 册的单元编排。输入必须每词一条、级别为 A1–C2。
 * 所有输入词都会且只会出现在一个单元里。
 */
export function buildZhiyuVolumes(words: ZhiyuWordInput[]): ZhiyuVolumePlan[] {
  const seen = new Set<string>()
  for (const item of words) {
    if (!item.word.trim()) throw new Error('知语主体单词：存在空词条')
    if (!ZHIYU_LEVELS.includes(item.level)) {
      throw new Error(`知语主体单词：未知级别 ${item.level}（${item.word}）`)
    }
    if (seen.has(item.word)) throw new Error(`知语主体单词：重复词条 ${item.word}`)
    seen.add(item.word)
  }

  return ZHIYU_LEVELS.map(level =>
    buildVolume(
      level,
      words.filter(item => item.level === level)
    )
  ).filter(volume => volume.wordCount > 0)
}
