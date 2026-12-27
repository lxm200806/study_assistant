import prisma from '../prisma/client'
import { todayKey } from '../utils/date-key'
import { kvDelete, kvGet, kvSet } from './kv.service'
import {
  SMS_TTL_MS,
  checkSmsChallenge,
  makeSmsChallenge,
  normalizeMainlandPhone,
  type SmsChallenge
} from './sms-code'
import {
  SMS_WAITS_MS,
  USERNAME_WAITS_MS,
  RegisterWaitError,
  cooldownAfter,
  visitDecision,
  waitText,
  type VisitQuota
} from './register-throttle'
import { sendTencentSms } from './tencent-sms'

const QUOTA_TTL_MS = 48 * 60 * 60 * 1000

type SmsPurpose = 'register' | 'login' | 'bind'

function keyOf(phone: string, purpose: SmsPurpose = 'register') {
  return `sms:${purpose}:${phone}`
}

function quotaKeyOf(phone: string, purpose: SmsPurpose): string {
  return purpose === 'register' ? `sms:quota:${phone}` : `sms:quota:${purpose}:${phone}`
}

function ipQuotaKeyOf(ip: string, purpose: SmsPurpose): string {
  return purpose === 'register' ? `sms:quota:ip:${ip}` : `sms:quota:${purpose}:ip:${ip}`
}

function randomCode() {
  return String(Math.floor(100000 + Math.random() * 900000))
}

function deny(decision: { waitMs: number; tomorrow?: boolean }, action: 'username' | 'sms'): never {
  const tomorrow = Boolean(decision.tomorrow)
  const message = tomorrow
    ? action === 'sms'
      ? '今天的验证码次数用完了，明天再试'
      : '今天检查次数用完了，明天再试'
    : waitText(decision.waitMs, false).replace(/再试$/, action === 'sms' ? '再获取验证码' : '再试')
  throw new RegisterWaitError(message, decision.waitMs, tomorrow)
}

async function reserveVisit(key: string, waits: number[], action: 'username' | 'sms', now: number, today: string) {
  const decision = visitDecision(await kvGet<VisitQuota>(key), now, today, waits)
  if (!decision.ok) deny(decision, action)
  return decision
}

async function saveVisit(key: string, count: number, now: number, today: string) {
  await kvSet(key, { count, lastAt: now, day: today }, QUOTA_TTL_MS)
}

export async function checkRegisterUsername(username: string, ip: string) {
  const name = username.trim()
  if (!name) throw new Error('请输入用户名')
  const now = Date.now()
  const today = todayKey(new Date(now))
  const key = `reg:name:${ip || 'unknown'}`
  const decision = await reserveVisit(key, USERNAME_WAITS_MS, 'username', now, today)
  const existing = await prisma.user.findUnique({ where: { username: name }, select: { id: true } })
  await saveVisit(key, decision.count, now, today)
  return {
    available: !existing,
    ...cooldownAfter(decision.count, USERNAME_WAITS_MS)
  }
}

interface SmsSendResult {
  debugCode?: string
  cooldownMs: number
  tomorrow: boolean
}

async function sendSmsForPurpose(
  purpose: SmsPurpose,
  phone: string,
  ip = ''
): Promise<SmsSendResult> {
  const now = Date.now()
  const today = todayKey(new Date(now))
  const phoneQuotaKey = quotaKeyOf(phone, purpose)
  const phoneDecision = await reserveVisit(phoneQuotaKey, SMS_WAITS_MS, 'sms', now, today)
  const trackIp = Boolean(ip) && process.env.NODE_ENV !== 'test'
  const ipQuotaKey = ipQuotaKeyOf(ip, purpose)
  const ipDecision = trackIp ? await reserveVisit(ipQuotaKey, SMS_WAITS_MS, 'sms', now, today) : null
  const code = randomCode()
  if (process.env.NODE_ENV !== 'test') await sendTencentSms(phone, code)
  await kvSet(keyOf(phone, purpose), makeSmsChallenge(phone, code, now), SMS_TTL_MS)
  await saveVisit(phoneQuotaKey, phoneDecision.count, now, today)
  if (ipDecision) await saveVisit(ipQuotaKey, ipDecision.count, now, today)
  const next = cooldownAfter(phoneDecision.count, SMS_WAITS_MS)
  if (process.env.NODE_ENV === 'test') return { debugCode: code, ...next }
  return next
}

async function assertSmsForPurpose(
  purpose: SmsPurpose,
  phoneInput: string,
  code: string
): Promise<string> {
  const phone = normalizeMainlandPhone(phoneInput)
  if (!phone) throw new Error('请输入正确的手机号')
  const key = keyOf(phone, purpose)
  const challenge = await kvGet<SmsChallenge>(key)
  const result = checkSmsChallenge(phone, code, challenge, Date.now())
  if (result === 'expired') throw new Error('验证码已过期')
  if (result !== 'ok') throw new Error('验证码不正确')
  await kvDelete(key)
  return phone
}

export async function sendRegisterSms(phoneInput: string, ip = ''): Promise<SmsSendResult> {
  const phone = normalizeMainlandPhone(phoneInput)
  if (!phone) throw new Error('请输入正确的手机号')
  const taken = await prisma.user.findUnique({ where: { phone }, select: { id: true } })
  if (taken) throw new Error('这个手机号已经注册')
  return sendSmsForPurpose('register', phone, ip)
}

export async function assertRegisterSms(phoneInput: string, code: string): Promise<string> {
  return assertSmsForPurpose('register', phoneInput, code)
}

/** 手机号验证码登录：只给已绑定手机号的账号发送。 */
export async function sendPhoneLoginSms(phoneInput: string, ip = ''): Promise<SmsSendResult> {
  const phone = normalizeMainlandPhone(phoneInput)
  if (!phone) throw new Error('请输入正确的手机号')
  const user = await prisma.user.findUnique({
    where: { phone },
    select: { id: true, disabledAt: true }
  })
  if (!user) throw new Error('该手机号还没有注册')
  if (user.disabledAt) throw new Error('账号已被禁用，请联系管理员')
  return sendSmsForPurpose('login', phone, ip)
}

export async function assertPhoneLoginSms(phoneInput: string, code: string): Promise<string> {
  return assertSmsForPurpose('login', phoneInput, code)
}

/** 已登录账号绑定/换绑手机号：无论手机号是否被占用都先发验证码，验证后再走冲突选择。 */
export async function sendBindPhoneSms(phoneInput: string, ip = ''): Promise<SmsSendResult> {
  const phone = normalizeMainlandPhone(phoneInput)
  if (!phone) throw new Error('请输入正确的手机号')
  return sendSmsForPurpose('bind', phone, ip)
}

export async function assertBindPhoneSms(phoneInput: string, code: string): Promise<string> {
  return assertSmsForPurpose('bind', phoneInput, code)
}
