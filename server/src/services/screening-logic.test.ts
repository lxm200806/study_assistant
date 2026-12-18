import { Rating } from 'ts-fsrs'
import { describe, expect, it } from 'vitest'
import { gradeDailyReview, gradeScreeningAnswer, placeScreeningAnswer } from './screening-logic'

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

describe('screening placement', () => {
  it('a corrected answer can return the same day without the 10 minute step', () => {
    expect(placeScreeningAnswer(false, true)).toEqual({
      schedule: Rating.Good,
      allowRepeat: true,
      lastCorrect: true
    })
  })

  it('a clean answer stays out until it is due', () => {
    expect(placeScreeningAnswer(true, true)).toEqual({
      schedule: Rating.Good,
      allowRepeat: false,
      lastCorrect: true
    })
  })

  it('a failed answer still has to come back', () => {
    expect(placeScreeningAnswer(false, false)).toEqual({
      schedule: Rating.Again,
      allowRepeat: false,
      lastCorrect: false
    })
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
