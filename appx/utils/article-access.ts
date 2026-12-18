import { isBrowserH5 } from '@/platform/runtime'

/** 文章练习只在网页版、并且当前是管理员账号时出现。 */
export function articlePracticeEnabled(isAdmin: boolean): boolean {
  return isAdmin && isBrowserH5()
}
