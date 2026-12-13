import { describe, expect, it } from 'vitest'
import { subjectForAccount } from '@/utils/account-access'

describe('subjectForAccount', () => {
  it('普通账号不能停在语文', () => {
    expect(subjectForAccount(false, 'chinese')).toBe('english')
    expect(subjectForAccount(false, 'english')).toBe('english')
  })

  it('管理员可以留在语文', () => {
    expect(subjectForAccount(true, 'chinese')).toBe('chinese')
    expect(subjectForAccount(true, 'english')).toBe('english')
  })
})
