import { describe, expect, it } from 'vitest'
import {
  checkSmsChallenge,
  makeSmsChallenge,
  normalizeMainlandPhone
} from './sms-code'

const phone = '13800138000'

describe('注册短信验证码', () => {
  it('只接受中国大陆 11 位手机号', () => {
    expect(normalizeMainlandPhone(' 13800138000 ')).toBe('13800138000')
    expect(normalizeMainlandPhone('23800138000')).toBeNull()
    expect(normalizeMainlandPhone('1380013800')).toBeNull()
  })

  it('5 分钟内验证码正确才能通过，用过或过期都不行', () => {
    const challenge = makeSmsChallenge(phone, '123456', 0)
    expect(checkSmsChallenge(phone, '123456', challenge, 4 * 60 * 1000)).toBe('ok')
    expect(checkSmsChallenge(phone, '000000', challenge, 1000)).toBe('mismatch')
    expect(checkSmsChallenge(phone, '123456', challenge, 5 * 60 * 1000)).toBe('expired')
    expect(checkSmsChallenge(phone, '123456', null, 0)).toBe('missing')
  })
})
