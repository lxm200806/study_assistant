import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sendTencentSms } from './tencent-sms'

describe('sendTencentSms', () => {
  beforeEach(() => {
    process.env.SMS_SECRET_ID = 'AKIDtest'
    process.env.SMS_SECRET_KEY = 'secret'
    process.env.SMS_SDK_APP_ID = '1400000001'
    process.env.SMS_SIGN_NAME = '知语'
    process.env.SMS_TEMPLATE_ID = '100001'
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('sends code and valid minutes matching the two-variable template', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ Response: { SendStatusSet: [{ Code: 'Ok' }] } }), { status: 200 })
    )
    vi.stubGlobal('fetch', fetchMock)

    await sendTencentSms('13800138000', '123456')

    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body))
    expect(body.TemplateParamSet).toEqual(['123456', '5'])
    expect(body.PhoneNumberSet).toEqual(['+8613800138000'])
  })
})
