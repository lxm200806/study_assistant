import {
  createCipheriv,
  createSign,
  createVerify,
  generateKeyPairSync
} from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  WechatPayClient,
  WechatPayError,
  buildJsapiPayParams,
  type WechatJsapiPayParams,
  type WechatPayConfig
} from './wechat-pay.service'

const API_V3_KEY = '0123456789abcdef0123456789abcdef'
const SERIAL = 'platform-serial-1'

function keys() {
  return generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  })
}

const merchantKeys = keys()
const platformKeys = keys()

function config(overrides: Partial<WechatPayConfig> = {}): WechatPayConfig {
  return {
    mchid: 'mch-1',
    appid: 'wx-app-1',
    apiV3Key: API_V3_KEY,
    serialNo: 'merchant-serial-1',
    privateKeyPem: merchantKeys.privateKey,
    notifyUrl: 'https://example.com/api/billing/wechat/notify',
    platformCerts: { [SERIAL]: platformKeys.publicKey },
    apiBase: 'https://api.mch.weixin.qq.com',
    description: '知语会员',
    h5AppName: '知语',
    h5AppUrl: 'https://example.com',
    ...overrides
  }
}

function fetchResponse(body: unknown, status = 200): typeof fetch {
  return vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body)
  })) as unknown as typeof fetch
}

function signedNotify(
  plaintext: Record<string, unknown>,
  options: {
    timestamp?: string
    signatureKey?: string
    associatedData?: string
    eventType?: string
  } = {}
) {
  const nonce = 'notify-nonce-1'
  const associatedData = options.associatedData ?? 'transaction'
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(API_V3_KEY), Buffer.from(nonce))
  cipher.setAAD(Buffer.from(associatedData))
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(plaintext), 'utf8'),
    cipher.final()
  ])
  const ciphertext = Buffer.concat([encrypted, cipher.getAuthTag()]).toString('base64')
  const payload = {
    id: 'notify-1',
    event_type: options.eventType ?? 'TRANSACTION.SUCCESS',
    resource: {
      algorithm: 'AEAD_AES_256_GCM',
      ciphertext,
      nonce,
      associated_data: associatedData
    }
  }
  const rawBody = JSON.stringify(payload)
  const timestamp = options.timestamp ?? '1700000000'
  const message = `${timestamp}\n${nonce}\n${rawBody}\n`
  const signature = createSign('RSA-SHA256')
    .update(message)
    .sign(options.signatureKey || platformKeys.privateKey, 'base64')
  return {
    rawBody,
    timestamp,
    headers: {
      'wechatpay-timestamp': timestamp,
      'wechatpay-nonce': nonce,
      'wechatpay-signature': signature,
      'wechatpay-serial': SERIAL
    }
  }
}

describe('WechatPayClient', () => {
  it('creates a Native payment and signs the request', async () => {
    const fetchImpl = fetchResponse({
      prepay_id: 'prepay-1',
      code_url: 'weixin://wxpay/bizpayurl?pr=abc'
    })
    const client = new WechatPayClient(config(), fetchImpl)

    const result = await client.createPayment({
      outTradeNo: 'order-1',
      amountCents: 2_990,
      channel: 'native'
    })

    expect(result).toMatchObject({
      channel: 'native',
      prepayId: 'prepay-1',
      codeUrl: 'weixin://wxpay/bizpayurl?pr=abc'
    })
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      { method: string; headers: Record<string, string>; body: string }
    ]
    expect(url).toBe('https://api.mch.weixin.qq.com/v3/pay/transactions/native')
    expect(init.method).toBe('POST')

    const body = JSON.parse(init.body) as Record<string, unknown>
    expect(body).toMatchObject({
      appid: 'wx-app-1',
      mchid: 'mch-1',
      out_trade_no: 'order-1',
      amount: { total: 2_990, currency: 'CNY' }
    })

    const authorization = init.headers.Authorization
    const value = (name: string) =>
      authorization.match(new RegExp(`${name}="([^"]+)"`))?.[1] || ''
    const timestamp = value('timestamp')
    const nonce = value('nonce_str')
    const signature = value('signature')
    expect(value('mchid')).toBe('mch-1')
    const message = `POST\n/v3/pay/transactions/native\n${timestamp}\n${nonce}\n${init.body}\n`
    expect(
      createVerify('RSA-SHA256').update(message).verify(merchantKeys.publicKey, signature, 'base64')
    ).toBe(true)
  })

  it('creates an H5 payment with scene info and redirect', async () => {
    const fetchImpl = fetchResponse({ h5_url: 'https://wx.example/h5?foo=1' })
    const client = new WechatPayClient(
      config({ h5RedirectUrl: 'https://example.com/pay-return' }),
      fetchImpl
    )

    const result = await client.createPayment({
      outTradeNo: 'order-2',
      amountCents: 19_900,
      channel: 'h5',
      clientIp: '1.2.3.4'
    })

    expect(result.channel).toBe('h5')
    if (result.channel === 'h5') {
      expect(result.h5Url).toContain('redirect_url=https%3A%2F%2Fexample.com%2Fpay-return')
    }
    const body = JSON.parse(
      (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body as string
    ) as { scene_info: { payer_client_ip: string; h5_info: { type: string } } }
    expect(body.scene_info).toMatchObject({
      payer_client_ip: '1.2.3.4',
      h5_info: { type: 'Wap' }
    })
  })

  it('queries a transaction by out_trade_no', async () => {
    const fetchImpl = fetchResponse({
      trade_state: 'SUCCESS',
      transaction_id: 'wx-tx-1',
      appid: 'wx-app-1',
      mchid: 'mch-1',
      out_trade_no: 'order-1',
      amount: { total: 2_990 }
    })
    const client = new WechatPayClient(config(), fetchImpl)

    const result = await client.queryOrder('order-1')

    expect(result).toMatchObject({
      tradeState: 'SUCCESS',
      transactionId: 'wx-tx-1',
      amountCents: 2_990
    })
    const [url] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string]
    expect(url).toContain('/v3/pay/transactions/out-trade-no/order-1?mchid=mch-1')
  })

  it('verifies and decrypts a payment notification', () => {
    const client = new WechatPayClient(config())
    const notify = signedNotify({
      appid: 'wx-app-1',
      mchid: 'mch-1',
      out_trade_no: 'order-1',
      transaction_id: 'wx-tx-1',
      trade_state: 'SUCCESS',
      amount: { total: 2_990 },
      success_time: '2026-01-01T00:00:00+08:00'
    })

    const result = client.verifyNotification(
      notify.headers,
      notify.rawBody,
      Number(notify.timestamp)
    )

    expect(result.eventType).toBe('TRANSACTION.SUCCESS')
    expect(result.resource).toMatchObject({
      outTradeNo: 'order-1',
      transactionId: 'wx-tx-1',
      tradeState: 'SUCCESS',
      amountCents: 2_990
    })
  })

  it('closes a transaction by out_trade_no', async () => {
    const fetchImpl = fetchResponse({}, 204)
    const client = new WechatPayClient(config(), fetchImpl)

    await client.closeOrder('order-1')

    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      { method: string; body: string }
    ]
    expect(url).toBe(
      'https://api.mch.weixin.qq.com/v3/pay/transactions/out-trade-no/order-1/close'
    )
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ mchid: 'mch-1' })
  })

  it('creates a refund with the configured refund notify url', async () => {
    const fetchImpl = fetchResponse({ refund_id: 'wx-refund-1', status: 'PROCESSING' })
    const client = new WechatPayClient(
      config({ refundNotifyUrl: 'https://example.com/api/billing/wechat/refund-notify' }),
      fetchImpl
    )

    const result = await client.refund({
      outTradeNo: 'order-1',
      outRefundNo: 'refund-1',
      amountCents: 500,
      totalCents: 2_990,
      reason: '测试退款'
    })

    expect(result).toEqual({ refundId: 'wx-refund-1', status: 'PROCESSING' })
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      { method: string; body: string }
    ]
    expect(url).toBe('https://api.mch.weixin.qq.com/v3/refund/domestic/refunds')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({
      out_trade_no: 'order-1',
      out_refund_no: 'refund-1',
      reason: '测试退款',
      notify_url: 'https://example.com/api/billing/wechat/refund-notify',
      amount: { refund: 500, total: 2_990, currency: 'CNY' }
    })
  })

  it('decrypts a refund notification', () => {
    const client = new WechatPayClient(config())
    const notify = signedNotify(
      {
        mchid: 'mch-1',
        out_trade_no: 'order-1',
        out_refund_no: 'refund-1',
        refund_id: 'wx-refund-1',
        refund_status: 'SUCCESS',
        amount: { total: 2_990, refund: 500 }
      },
      { eventType: 'REFUND.SUCCESS' }
    )

    const result = client.verifyNotification(
      notify.headers,
      notify.rawBody,
      Number(notify.timestamp)
    )

    expect(result.eventType).toBe('REFUND.SUCCESS')
    expect(result.resource).toMatchObject({
      outTradeNo: 'order-1',
      outRefundNo: 'refund-1',
      refundId: 'wx-refund-1',
      refundStatus: 'SUCCESS',
      totalAmountCents: 2_990,
      refundAmountCents: 500
    })
  })

  it('rejects a notification with an invalid signature', () => {
    const client = new WechatPayClient(config())
    const notify = signedNotify(
      { out_trade_no: 'order-1', trade_state: 'SUCCESS' },
      { signatureKey: merchantKeys.privateKey }
    )

    expect(() =>
      client.verifyNotification(notify.headers, notify.rawBody, Number(notify.timestamp))
    ).toThrow(WechatPayError)
  })

  it('returns a clear error for WeChat API failures', async () => {
    const fetchImpl = fetchResponse({ code: 'PARAM_ERROR', message: 'bad amount' }, 400)
    const client = new WechatPayClient(config(), fetchImpl)

    await expect(
      client.createPayment({ outTradeNo: 'order-1', amountCents: 100, channel: 'native' })
    ).rejects.toMatchObject({ code: 'PARAM_ERROR', status: 400 })
  })
})

describe('WechatPayClient JSAPI', () => {
  it('creates a JSAPI payment with payer openid and signed pay params', async () => {
    const fetchImpl = fetchResponse({ prepay_id: 'prepay-jsapi' })
    const client = new WechatPayClient(config(), fetchImpl)

    const result = await client.createPayment({
      outTradeNo: 'order-jsapi',
      amountCents: 100,
      channel: 'jsapi',
      payerOpenid: 'openid-1'
    })

    expect(result).toMatchObject({
      channel: 'jsapi',
      appid: 'wx-app-1',
      prepayId: 'prepay-jsapi'
    })
    const jsapi = (result as { jsapi: WechatJsapiPayParams }).jsapi
    expect(jsapi).toMatchObject({
      appId: 'wx-app-1',
      package: 'prepay_id=prepay-jsapi',
      signType: 'RSA'
    })
    const message = `${jsapi.appId}\n${jsapi.timeStamp}\n${jsapi.nonceStr}\n${jsapi.package}\n`
    expect(
      createVerify('RSA-SHA256')
        .update(message)
        .verify(merchantKeys.publicKey, jsapi.paySign, 'base64')
    ).toBe(true)

    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      { body: string }
    ]
    expect(url).toBe('https://api.mch.weixin.qq.com/v3/pay/transactions/jsapi')
    const body = JSON.parse(init.body) as Record<string, unknown>
    expect(body).toMatchObject({
      appid: 'wx-app-1',
      out_trade_no: 'order-jsapi',
      payer: { openid: 'openid-1' }
    })
    expect(body.scene_info).toBeUndefined()
  })

  it('creates a mini-program JSAPI payment with the mini-program appid', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ prepay_id: 'prepay-mp' })
    }))
    const client = new WechatPayClient(config(), fetchImpl as unknown as typeof fetch)

    const result = await client.createPayment({
      outTradeNo: 'order-mp',
      amountCents: 100,
      channel: 'miniprogram',
      payAppId: 'wx-mp-1',
      payerOpenid: 'mp-openid'
    })

    expect(result).toMatchObject({
      channel: 'miniprogram',
      appid: 'wx-mp-1',
      prepayId: 'prepay-mp'
    })
    const jsapi = (result as { jsapi: WechatJsapiPayParams }).jsapi
    expect(jsapi).toMatchObject({
      appId: 'wx-mp-1',
      package: 'prepay_id=prepay-mp',
      signType: 'RSA'
    })
    const message = `${jsapi.appId}\n${jsapi.timeStamp}\n${jsapi.nonceStr}\n${jsapi.package}\n`
    expect(
      createVerify('RSA-SHA256')
        .update(message)
        .verify(merchantKeys.publicKey, jsapi.paySign, 'base64')
    ).toBe(true)

    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      { body: string }
    ]
    expect(url).toBe('https://api.mch.weixin.qq.com/v3/pay/transactions/jsapi')
    const body = JSON.parse(init.body) as Record<string, unknown>
    expect(body).toMatchObject({
      appid: 'wx-mp-1',
      out_trade_no: 'order-mp',
      payer: { openid: 'mp-openid' }
    })
  })

  it('requires a pay appid for mini-program payments', async () => {
    const fetchImpl = vi.fn()
    const client = new WechatPayClient(config(), fetchImpl as unknown as typeof fetch)

    await expect(
      client.createPayment({
        outTradeNo: 'order-mp',
        amountCents: 100,
        channel: 'miniprogram',
        payerOpenid: 'mp-openid'
      })
    ).rejects.toMatchObject({ code: 'WECHAT_MP_APPID_MISSING' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('requires payer openid for JSAPI payments', async () => {
    const fetchImpl = vi.fn()
    const client = new WechatPayClient(config(), fetchImpl as unknown as typeof fetch)

    await expect(
      client.createPayment({ outTradeNo: 'order-1', amountCents: 100, channel: 'jsapi' })
    ).rejects.toMatchObject({ code: 'WECHAT_JSAPI_OPENID_MISSING' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('builds deterministic JSAPI pay params with a verifiable signature', () => {
    const params = buildJsapiPayParams({
      appid: 'wx-app-1',
      prepayId: 'prepay-1',
      privateKeyPem: merchantKeys.privateKey,
      timeStamp: '1700000000',
      nonceStr: 'nonce-1'
    })
    expect(params).toMatchObject({
      appId: 'wx-app-1',
      timeStamp: '1700000000',
      nonceStr: 'nonce-1',
      package: 'prepay_id=prepay-1',
      signType: 'RSA'
    })
    const message = 'wx-app-1\n1700000000\nnonce-1\nprepay_id=prepay-1\n'
    expect(
      createVerify('RSA-SHA256')
        .update(message)
        .verify(merchantKeys.publicKey, params.paySign, 'base64')
    ).toBe(true)
  })
})
