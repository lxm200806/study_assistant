import { describe, expect, it } from 'vitest'
import { TOPIC_CATEGORIES, coarseTheme, presentCoarseThemes } from './index'

const EXPECTED: Record<string, string> = {
  daily: '生活',
  city: '生活',
  travel: '生活',
  education: '学习',
  work: '学习',
  nature: '自然',
  science: '自然',
  technology: '自然',
  environment: '自然',
  health: '身心',
  emotion: '身心',
  thinking: '身心',
  society: '社会',
  government: '社会',
  economy: '社会',
  history: '社会',
  media: '社会',
  arts: '文体',
  sport: '文体',
  uncategorized: '其他'
}

describe('coarseTheme', () => {
  it('把细主题合并成生活、学习、自然、身心、社会、文体、其他', () => {
    for (const topic of TOPIC_CATEGORIES) {
      expect(coarseTheme(topic.id).label).toBe(EXPECTED[topic.id])
    }
  })

  it('旧主题名和空值归到同一类', () => {
    expect(coarseTheme('school').label).toBe('学习')
    expect(coarseTheme('daily-life').label).toBe('生活')
    expect(coarseTheme(null).label).toBe('其他')
    expect(coarseTheme('nope').label).toBe('其他')
  })

  it('只列出有词的粗主题，并按固定顺序', () => {
    expect(presentCoarseThemes(['sport', 'daily', 'sport']).map(item => item.label)).toEqual(['生活', '文体'])
    expect(presentCoarseThemes([])).toEqual([])
  })
})
