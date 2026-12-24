import {
  decodeFilters,
  GRADES,
  KINDS,
  LEVELS,
  minutesToEnergy,
  parseDailyMinutes,
  pointEnergy
} from './cards'
import {
  AUDIENCE_LABEL,
  DEFAULT_COURSE_NAME,
  DEFAULT_DAILY_MINUTES,
  DIFFICULTIES,
  DIFFICULTY_LABEL,
  KIND_LABEL,
  MASTERY_KNOWN,
  QUESTION_TYPE_LABEL,
  type PointLike
} from './constants'
import { parseOptions } from './entries'
import { findPack } from './materials'
import * as sm2 from './sm2'
import { MODE_OPTIONS } from './study-modes'

function asDay(value: Date | string | null | undefined): string {
  if (!value) return ''
  return sm2.formatDay(value)
}

/** 把点卡行 / 复习状态行归一成统一的 PointLike。 */
export function toPointLike(row: {
  id: string
  kind: string
  level: string
  grade: string
  prompt: string
  answer: string
  tags: string
  source: string
  pointKey?: string | null
  groupKey?: string
  subGroupKey?: string
  entryKey?: string
  lemma?: string
  questionType?: string
  audience?: string
  difficulty?: string
  isActive?: boolean
  options?: unknown
  n?: number | null
  ef?: number | null
  interval?: number | null
  due?: Date | string | null
  lapses?: number | null
  last?: Date | string | null
}): PointLike {
  return {
    id: row.id,
    kind: row.kind,
    level: row.level,
    grade: row.grade,
    prompt: row.prompt,
    answer: row.answer,
    tags: row.tags,
    source: row.source,
    point_key: row.pointKey || '',
    group_key: row.groupKey || '',
    sub_group_key: row.subGroupKey || '',
    entry_key: row.entryKey || '',
    lemma: row.lemma || '',
    question_type: row.questionType || 'dictation',
    audience: row.audience || 'all',
    difficulty: row.difficulty || '',
    active: row.isActive !== false,
    options: parseOptions(row.options),
    n: row.n,
    ef: row.ef,
    interval: row.interval,
    due: asDay(row.due),
    lapses: row.lapses,
    last: asDay(row.last) || null
  }
}

export function metaPayload() {
  return {
    kinds: KINDS.map(id => ({ id, label: KIND_LABEL[id] })),
    levels: [...LEVELS],
    grades: [...GRADES],
    questionTypes: Object.entries(QUESTION_TYPE_LABEL).map(([id, label]) => ({ id, label })),
    audiences: Object.entries(AUDIENCE_LABEL).map(([id, label]) => ({ id, label })),
    difficulties: Object.entries(DIFFICULTY_LABEL).map(([id, label]) => ({ id, label })),
    studyModes: [...MODE_OPTIONS]
  }
}

export function decorateLibraryItem(
  row: PointLike & {
    resource_slug?: string
    resource_filename?: string
    entry_grades?: string
    entry_levels?: string
  },
  hideAnswer = false
) {
  const spec = findPack(row.resource_slug || '')
  const data: Record<string, unknown> = {
    ...row,
    resourceTitle: spec?.title || row.resource_filename || '',
    sourceResourceId: row.source_resource_id,
    pointKey: row.point_key || '',
    groupKey: row.group_key || '',
    subGroupKey: row.sub_group_key || '',
    entryKey: row.entry_key || '',
    lemma: row.lemma || '',
    questionType: row.question_type || 'dictation',
    audience: row.audience || 'all',
    difficulty: row.difficulty || '',
    options: parseOptions(row.options),
    energy: pointEnergy(row),
    entryGrades: row.entry_grades || '',
    entryLevels: row.entry_levels || ''
  }
  if (hideAnswer) delete data.answer
  return data
}

export function courseFilters(course: {
  kinds: string
  levels: string
  grades: string
  difficulties: string
}) {
  const kinds = decodeFilters(course.kinds, KINDS)
  const levels = decodeFilters(course.levels, LEVELS)
  const grades = decodeFilters(course.grades, GRADES)
  const difficulties = decodeFilters(course.difficulties, DIFFICULTIES)
  return {
    kinds: kinds.length ? kinds : [...KINDS],
    levels: levels.length ? levels : [...LEVELS],
    grades,
    difficulties: difficulties.length ? difficulties : [...DIFFICULTIES]
  }
}

export function isDefaultCourse(course: { name: string }) {
  return course.name === DEFAULT_COURSE_NAME
}

export function courseEnergyBudget(dailyMinutes: number) {
  return Math.max(8, Math.round(minutesToEnergy(dailyMinutes || DEFAULT_DAILY_MINUTES) / 2))
}

export function serializeCourse(
  row: {
    id: string
    name: string
    note: string
    kinds: string
    levels: string
    grades: string
    difficulties: string
    dailyMinutes: number
    reviewDefaultTest: boolean
    createdAt?: Date
  },
  itemCount?: number,
  plan?: unknown,
  publishedCount?: number,
  progress?: unknown
) {
  const data: Record<string, unknown> = {
    ...row,
    kinds: decodeFilters(row.kinds, KINDS),
    levels: decodeFilters(row.levels, LEVELS),
    grades: decodeFilters(row.grades, GRADES),
    difficulties: decodeFilters(row.difficulties, DIFFICULTIES),
    newEnergy: courseEnergyBudget(row.dailyMinutes),
    reviewEnergy: courseEnergyBudget(row.dailyMinutes),
    dailyMinutes: parseDailyMinutes(row.dailyMinutes),
    reviewDefaultTest: Boolean(row.reviewDefaultTest),
    isDefault: isDefaultCourse(row)
  }
  if (itemCount != null) {
    data.itemCount = itemCount
    data.item_count = itemCount
  }
  if (publishedCount != null) {
    data.publishedCount = publishedCount
    data.pendingCount = Math.max(0, publishedCount - Number(data.itemCount || 0))
  }
  if (plan != null) data.plan = plan
  if (progress != null) data.progress = progress
  return data
}

export function serializePoint(point: PointLike, extra?: Record<string, unknown>) {
  const data: Record<string, unknown> = {
    id: point.id,
    kind: point.kind,
    level: point.level,
    grade: point.grade || '',
    prompt: point.prompt,
    tags: point.tags,
    source: point.source,
    fresh: !point.last,
    due: point.due || null,
    pointKey: point.point_key || '',
    groupKey: point.group_key || '',
    subGroupKey: point.sub_group_key || '',
    entryKey: point.entry_key || '',
    lemma: point.lemma || '',
    questionType: point.question_type || 'dictation',
    audience: point.audience || 'all',
    difficulty: point.difficulty || '',
    active: point.active !== false,
    energy: pointEnergy(point)
  }
  if (extra) Object.assign(data, extra)
  return data
}

/** 每道题只看最新一次作答记录（按传入顺序覆盖），把最近一次 quality < 3 的题视为错题。 */
export function failedIdsFromLogs(logs: Array<{ point_id: string; quality: number }>): Set<string> {
  const latest = new Map<string, number>()
  for (const row of logs) latest.set(row.point_id, Number(row.quality || 0))
  return new Set([...latest.entries()].filter(([, quality]) => quality < 3).map(([id]) => id))
}

/** 掌握分对应的复习间隔（天）。 */
export function reviewIntervalForScore(score: number): number {
  if (score < 30) return 1
  if (score < 50) return 2
  if (score < 65) return 4
  if (score < MASTERY_KNOWN) return 7
  return 21 + Math.max(0, Math.floor((score - MASTERY_KNOWN) / 2))
}

export interface CourseStatsEntryLike {
  kind: string
  mastered: boolean
  last: string | null
  masteryScore: number
  study_count: number
  review_count: number
  error_count: number
}

export interface CourseMasterySummary {
  total: number
  mastered: number
  learning: number
  unseen: number
  average: number
  weakKinds: Array<{ kind: string; label: string; errors: number; attempts: number }>
}

/** 课程统计汇总：掌握/学习中/未学数量、平均掌握分与最薄弱的前三类。 */
export function summarizeCourseMastery(entries: CourseStatsEntryLike[]): CourseMasterySummary {
  const mastered = entries.filter(item => item.mastered).length
  const unseen = entries.filter(item => !item.last).length
  const learning = Math.max(0, entries.length - mastered - unseen)
  const kindCounts: Record<string, { attempts: number; errors: number }> = {}
  for (const item of entries) {
    const stats = kindCounts[item.kind] || (kindCounts[item.kind] = { attempts: 0, errors: 0 })
    stats.attempts += item.study_count + item.review_count
    stats.errors += item.error_count
  }
  return {
    total: entries.length,
    mastered,
    learning,
    unseen,
    average: entries.length
      ? Math.round(entries.reduce((sum, item) => sum + item.masteryScore, 0) / entries.length)
      : 0,
    weakKinds: Object.entries(kindCounts)
      .filter(([, stats]) => stats.errors > 0)
      .sort((a, b) => b[1].errors - a[1].errors)
      .slice(0, 3)
      .map(([kind, stats]) => ({
        kind,
        label: KIND_LABEL[kind as keyof typeof KIND_LABEL] || kind,
        errors: stats.errors,
        attempts: stats.attempts
      }))
  }
}
