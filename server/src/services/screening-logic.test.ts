import { Rating } from 'ts-fsrs'
import { describe, expect, it } from 'vitest'
import { gradeDailyReview, gradeScreeningAnswer } from './screening-logic'

describe('screening grade', () => {
  it('only a clean first try is Good', () => {
    expect(gradeScreeningAnswer(true, true)).toEqual({ grade: Rating.Good, name: 'good' })
  })

  it('a corrected mistake is Hard, not Good', () => {
    expect(gradeScreeningAnswer(false, true)).toEqual({ grade: Rating.Hard, name: 'hard' })
  })

  it('an uncorrected answer is Again', () => {
    expect(gradeScreeningAnswer(false, false)).toEqual({ grade: Rating.Again, name: 'again' })
  })
})

describe('daily review grade', () => {
  it('uses the last answer of the day', () => {
    expect(gradeDailyReview(true, false)).toEqual({ grade: Rating.Again, name: 'again' })
  })

  it('keeps a clean first try as Good', () => {
    expect(gradeDailyReview(true, true)).toEqual({ grade: Rating.Good, name: 'good' })
  })

  it('turns a corrected mistake into Hard', () => {
    expect(gradeDailyReview(false, true)).toEqual({ grade: Rating.Hard, name: 'hard' })
  })
})
