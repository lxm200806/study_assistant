import { createHash, createHmac } from 'crypto'
import { normalizeMainlandPhone, SMS_TTL_MS } from './sms-code'

const HOST = 'sms.tencentcloudapi.com'
const SERVICE = 'sms'
const ACTION = 'SendSms'
const VERSION = '2021-01-11'
const REGION = 'ap-guangzhou'
/** 模板 {2} 的有效期（分钟），与验证码 TTL 一致。 */
const TEMPLATE_VALID_MINUTES = Math.max(1, Math.round(SMS_TTL_MS / 60_000))

export type TencentSmsConfig = {
  secretId: string
  secretKey: string
  sdkAppId: string
  signName: string
  templateId: string
}

export function tencentSmsConfig(): TencentSmsConfig | null {
  const secretId = process.env.SMS_SECRET_ID?.trim()
  const secretKey = process.env.SMS_SECRET_KEY?.trim()
  const sdkAppId = process.env.SMS_SDK_APP_ID?.trim()
  const signName = process.env.SMS_SIGN_NAME?.trim()
  const templateId = process.env.SMS_TEMPLATE_ID?.trim()
  if (!secretId || !secretKey || !sdkAppId || !signName || !templateId) return null
  return { secretId, secretKey, sdkAppId, signName, templateId }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac('sha256', key).update(value).digest()
}

export function signTencentSms(config: TencentSmsConfig, payload: string, timestamp: number): string {
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10)
  const canonicalHeaders = `content-type:application/json; charset=utf-8\nhost:${HOST}\n`
  const signedHeaders = 'content-type;host'
  const canonicalRequest = ['POST', '/', '', canonicalHeaders, signedHeaders, sha256(payload)].join('\n')
  const scope = `${date}/${SERVICE}/tc3_request`
  const stringToSign = ['TC3-HMAC-SHA256', String(timestamp), scope, sha256(canonicalRequest)].join('\n')
  const signingKey = hmac(hmac(hmac(`TC3${config.secretKey}`, date), SERVICE), 'tc3_request')
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex')
  return `TC3-HMAC-SHA256 Credential=${config.secretId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
}

export async function sendTencentSms(phone: string, code: string): Promise<void> {
  const config = tencentSmsConfig()
  if (!config) throw new Error('短信还没配置好')
  const normalized = normalizeMainlandPhone(phone)
  if (!normalized) throw new Error('请输入正确的手机号')
  const payload = JSON.stringify({
    PhoneNumberSet: [`+86${normalized}`],
    SmsSdkAppId: config.sdkAppId,
    SignName: config.signName,
    TemplateId: config.templateId,
    // 模板变量：{1} 验证码，{2} 有效期（分钟）。
    TemplateParamSet: [code, String(TEMPLATE_VALID_MINUTES)]
  })
  const timestamp = Math.floor(Date.now() / 1000)
  const response = await fetch(`https://${HOST}`, {
    method: 'POST',
    headers: {
      Authorization: signTencentSms(config, payload, timestamp),
      'Content-Type': 'application/json; charset=utf-8',
      Host: HOST,
      'X-TC-Action': ACTION,
      'X-TC-Timestamp': String(timestamp),
      'X-TC-Version': VERSION,
      'X-TC-Region': REGION
    },
    body: payload
  })
  const body = (await response.json().catch(() => null)) as {
    Response?: { Error?: { Message?: string }; SendStatusSet?: { Code?: string; Message?: string }[] }
  } | null
  const error = body?.Response?.Error?.Message
  const status = body?.Response?.SendStatusSet?.[0]
  if (!response.ok || error || status?.Code !== 'Ok') {
    console.error('[sms] tencent send failed:', error || status?.Message || response.status)
    throw new Error('短信发送失败，请稍后再试')
  }
}
