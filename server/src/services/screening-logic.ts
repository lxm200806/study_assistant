import { Rating, type Grade } from 'ts-fsrs'

export type ScreenSkill = 'reading' | 'typing'
export type ScreenGradeName = 'good' | 'hard' | 'again'

export interface ScreenGrade {
  grade: Grade
  name: ScreenGradeName
}

/**
 * 每日结算只看当天表现：
 * - 当天最后一次没对 → Again（隔天结算时仍算 lapse）；
 * - 一次全对 → Good；
 * - 有错但最后改对 → Hard。
 * 快速筛选与该规则兼容：筛选时第一次对 ⇒ 最后一次也对。
 */
export function gradeDailyReview(
  firstTryCorrect: boolean,
  lastCorrect: boolean
): ScreenGrade {
  if (!lastCorrect) return { grade: Rating.Again, name: 'again' }
  if (firstTryCorrect) return { grade: Rating.Good, name: 'good' }
  return { grade: Rating.Hard, name: 'hard' }
}

/** 快速筛选的一次性评级。 */
export function gradeScreeningAnswer(
  firstTryCorrect: boolean,
  eventuallyCorrect: boolean
): ScreenGrade {
  return gradeDailyReview(firstTryCorrect, eventuallyCorrect)
}
