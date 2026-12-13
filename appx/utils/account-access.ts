/** 口语、语文只对管理员开放。普通账号固定英语。 */
export function subjectForAccount(
  isAdmin: boolean,
  subject: string | null | undefined
): 'english' | 'chinese' {
  if (isAdmin && subject === 'chinese') return 'chinese'
  return 'english'
}
