import { describe, expect, it } from 'vitest'
import { encodeFilters, GRADES, KINDS, LEVELS } from './cards'
import { DEFAULT_COURSE_NAME, DEFAULT_DAILY_MINUTES, DIFFICULTIES, KIND_LABEL, MASTERY_KNOWN } from './constants'
import {
  courseEnergyBudget,
  courseFilters,
  decorateLibraryItem,
  failedIdsFromLogs,
  isDefaultCourse,
  metaPayload,
  reviewIntervalForScore,
  serializeCourse,
  serializePoint,
  summarizeCourseMastery,
  toPointLike
} from './course-logic'
import { MODE_OPTIONS } from './study-modes'

describe('chinese course logic', () => {
  it('normalizes point rows with defaults and parsed options', () => {
    const point = toPointLike({
      id: 'p1',
      kind: 'idiom',
      level: 'primary',
      grade: '3',
      prompt: '画蛇添足',
      answer: '画蛇添足',
      tags: 'tag',
      source: 'pack',
      pointKey: 'pk1',
      groupKey: 'g1',
      options: '{"display":"看"}',
      due: '2026-12-24T00:00:00Z',
      last: new Date('2026-12-20T00:00:00Z')
    })
    expect(point).toMatchObject({
      id: 'p1',
      point_key: 'pk1',
      group_key: 'g1',
      sub_group_key: '',
      entry_key: '',
      lemma: '',
      question_type: 'dictation',
      audience: 'all',
      difficulty: '',
      active: true,
      options: { display: '看' },
      due: '2026-12-24',
      last: '2026-12-20'
    })

    const bare = toPointLike({
      id: 'p2',
      kind: 'poem',
      level: 'primary',
      grade: '',
      prompt: '静夜思',
      answer: '',
      tags: '',
      source: '',
      isActive: false
    })
    expect(bare).toMatchObject({ due: '', last: null, active: false, options: {} })
  })

  it('builds meta payload from constants', () => {
    const meta = metaPayload()
    expect(meta.kinds).toHaveLength(KINDS.length)
    expect(meta.kinds[0]).toEqual({ id: KINDS[0], label: KIND_LABEL[KINDS[0]] })
    expect(meta.levels).toEqual([...LEVELS])
    expect(meta.grades).toEqual([...GRADES])
    expect(meta.studyModes).toEqual([...MODE_OPTIONS])
    expect(meta.questionTypes.length).toBeGreaterThan(0)
    expect(meta.audiences.length).toBeGreaterThan(0)
    expect(meta.difficulties.length).toBeGreaterThan(0)
  })

  it('decorates library items and can hide answers', () => {
    const point = toPointLike({
      id: 'p1',
      kind: 'idiom',
      level: 'primary',
      grade: '3',
      prompt: '画蛇添足',
      answer: '画蛇添足',
      tags: '',
      source: '',
      pointKey: 'pk1',
      options: '{"display":"看"}'
    })
    const row = {
      ...point,
      resource_slug: 'not-a-pack',
      resource_filename: 'r.json',
      entry_grades: '3,4',
      entry_levels: 'primary'
    }
    const data = decorateLibraryItem(row)
    expect(data).toMatchObject({
      resourceTitle: 'r.json',
      pointKey: 'pk1',
      questionType: 'dictation',
      audience: 'all',
      options: { display: '看' },
      entryGrades: '3,4',
      entryLevels: 'primary',
      answer: '画蛇添足'
    })
    expect(typeof data.energy).toBe('number')
    const hidden = decorateLibraryItem(row, true)
    expect('answer' in hidden).toBe(false)
  })

  it('decodes course filters with defaults', () => {
    expect(courseFilters({ kinds: '', levels: '', grades: '', difficulties: '' })).toEqual({
      kinds: [...KINDS],
      levels: [...LEVELS],
      grades: [],
      difficulties: [...DIFFICULTIES]
    })
    expect(
      courseFilters({
        kinds: encodeFilters([KINDS[0], 'bad'], KINDS),
        levels: encodeFilters([LEVELS[0]], LEVELS),
        grades: encodeFilters([GRADES[0]], GRADES),
        difficulties: encodeFilters([DIFFICULTIES[0]], DIFFICULTIES)
      })
    ).toEqual({
      kinds: [KINDS[0]],
      levels: [LEVELS[0]],
      grades: [GRADES[0]],
      difficulties: [DIFFICULTIES[0]]
    })
  })

  it('recognizes the default course and computes energy budget', () => {
    expect(isDefaultCourse({ name: DEFAULT_COURSE_NAME })).toBe(true)
    expect(isDefaultCourse({ name: '自定义' })).toBe(false)
    expect(courseEnergyBudget(DEFAULT_DAILY_MINUTES)).toBe(30)
    expect(courseEnergyBudget(5)).toBe(10)
    expect(courseEnergyBudget(0)).toBe(30)
  })

  it('serializes course rows with counts and energy', () => {
    const row = {
      id: 'c1',
      name: '我的课程',
      note: '',
      kinds: encodeFilters([KINDS[0]], KINDS),
      levels: encodeFilters([LEVELS[0]], LEVELS),
      grades: '',
      difficulties: '',
      dailyMinutes: 15,
      reviewDefaultTest: true
    }
    expect(serializeCourse(row, 5, { a: 1 }, 8, { p: 1 })).toMatchObject({
      id: 'c1',
      kinds: [KINDS[0]],
      levels: [LEVELS[0]],
      grades: [],
      difficulties: [],
      newEnergy: 30,
      reviewEnergy: 30,
      dailyMinutes: 15,
      reviewDefaultTest: true,
      isDefault: false,
      itemCount: 5,
      item_count: 5,
      publishedCount: 8,
      pendingCount: 3,
      plan: { a: 1 },
      progress: { p: 1 }
    })

    const defaultCourse = serializeCourse({ ...row, name: DEFAULT_COURSE_NAME }, 10, undefined, 6)
    expect(defaultCourse).toMatchObject({ isDefault: true, pendingCount: 0 })
    expect('plan' in defaultCourse).toBe(false)

    const bare = serializeCourse(row)
    expect('item_count' in bare).toBe(false)
    expect('publishedCount' in bare).toBe(false)
  })

  it('serializes points for the client with energy and extras', () => {
    const fresh = serializePoint(
      toPointLike({
        id: 'p1',
        kind: 'idiom',
        level: 'primary',
        grade: '',
        prompt: 'x',
        answer: 'y',
        tags: '',
        source: '',
        pointKey: 'pk'
      })
    )
    expect(fresh).toMatchObject({
      id: 'p1',
      kind: 'idiom',
      level: 'primary',
      grade: '',
      fresh: true,
      due: null,
      pointKey: 'pk',
      questionType: 'dictation',
      audience: 'all',
      active: true
    })
    expect(typeof fresh.energy).toBe('number')

    const practiced = serializePoint(
      toPointLike({
        id: 'p2',
        kind: 'poem',
        level: 'primary',
        grade: '',
        prompt: 'x',
        answer: 'y',
        tags: '',
        source: '',
        last: '2026-12-24',
        due: '2026-12-25'
      }),
      { extra: 1, fresh: false }
    )
    expect(practiced).toMatchObject({ fresh: false, due: '2026-12-25', extra: 1 })
  })

  it('computes latest wrong ids from logs', () => {
    expect(
      [
        ...failedIdsFromLogs([
          { point_id: 'a', quality: 5 },
          { point_id: 'a', quality: 1 },
          { point_id: 'b', quality: 2 },
          { point_id: 'c', quality: 3 }
        ])
      ].sort()
    ).toEqual(['a', 'b'])
  })

  it('maps mastery score to review interval days', () => {
    expect(reviewIntervalForScore(0)).toBe(1)
    expect(reviewIntervalForScore(29)).toBe(1)
    expect(reviewIntervalForScore(30)).toBe(2)
    expect(reviewIntervalForScore(49)).toBe(2)
    expect(reviewIntervalForScore(50)).toBe(4)
    expect(reviewIntervalForScore(64)).toBe(4)
    expect(reviewIntervalForScore(65)).toBe(7)
    expect(reviewIntervalForScore(MASTERY_KNOWN - 1)).toBe(7)
    expect(reviewIntervalForScore(MASTERY_KNOWN)).toBe(21)
    expect(reviewIntervalForScore(MASTERY_KNOWN + 5)).toBe(23)
  })

  it('summarizes course mastery and weakest kinds', () => {
    const entries = [
      { kind: 'idiom', mastered: true, last: '2026-12-24', masteryScore: 90, study_count: 1, review_count: 2, error_count: 1 },
      { kind: 'poem', mastered: false, last: '2026-12-24', masteryScore: 60, study_count: 1, review_count: 0, error_count: 3 },
      { kind: 'poem', mastered: false, last: null, masteryScore: 0, study_count: 0, review_count: 0, error_count: 0 },
      { kind: 'wenyan', mastered: false, last: '2026-12-23', masteryScore: 40, study_count: 2, review_count: 1, error_count: 2 }
    ]
    expect(summarizeCourseMastery(entries)).toEqual({
      total: 4,
      mastered: 1,
      learning: 2,
      unseen: 1,
      average: 48,
      weakKinds: [
        { kind: 'poem', label: KIND_LABEL.poem, errors: 3, attempts: 1 },
        { kind: 'wenyan', label: KIND_LABEL.wenyan, errors: 2, attempts: 3 },
        { kind: 'idiom', label: KIND_LABEL.idiom, errors: 1, attempts: 3 }
      ]
    })
    expect(summarizeCourseMastery([])).toEqual({
      total: 0,
      mastered: 0,
      learning: 0,
      unseen: 0,
      average: 0,
      weakKinds: []
    })
  })
})
