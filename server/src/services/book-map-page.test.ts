import { describe, expect, it } from 'vitest'
import { sliceBookMapPage, type BookMapListWord } from './book-map-page'

function word(partial: Partial<BookMapListWord> & Pick<BookMapListWord, 'word'>): BookMapListWord {
  return {
    wordId: partial.word,
    display: '',
    wordClass: '',
    meaning: partial.meaning ?? '',
    phonetic: null,
    score: partial.score ?? 0,
    scorePracticed: partial.scorePracticed ?? false,
    todayScore: null,
    recognizeScore: 0,
    writeScore: 0,
    ...partial
  }
}

const words = [
  word({ word: 'cat', meaning: '猫', score: 0, scorePracticed: false }),
  word({ word: 'dog', meaning: '狗', score: 35, scorePracticed: true }),
  word({ word: 'bird', meaning: '鸟', score: 90, scorePracticed: true }),
  word({ word: 'zero', meaning: '零', score: 0, scorePracticed: true })
]

describe('sliceBookMapPage', () => {
  it('覆盖按整本书计算，不随筛选变', () => {
    const page = sliceBookMapPage(words, { filter: 'mastered', q: '', page: 1 })
    expect(page.summary).toMatchObject({ learning: 2, mastered: 1, unpracticed: 1, coverageRate: 75 })
    expect(page.words.map(item => item.word)).toEqual(['bird'])
    expect(page.matchCount).toBe(1)
  })

  it('未学只留没练过的，练过但 0 分仍算在学', () => {
    const page = sliceBookMapPage(words, { filter: 'new', q: '', page: 1 })
    expect(page.words.map(item => item.word)).toEqual(['cat'])
  })

  it('搜索词和释义，并且一页只返回请求的条数', () => {
    const many = Array.from({ length: 60 }, (_, index) => word({
      word: `w${index}`,
      meaning: index < 3 ? '苹果' : '其他',
      score: 10,
      scorePracticed: true
    }))
    const page = sliceBookMapPage(many, { filter: 'all', q: '苹果', page: 1, pageSize: 2 })
    expect(page.matchCount).toBe(3)
    expect(page.words).toHaveLength(2)
    expect(sliceBookMapPage(many, { filter: 'all', q: '苹果', page: 2, pageSize: 2 }).words.map(item => item.word))
      .toEqual(['w2'])
  })
})
