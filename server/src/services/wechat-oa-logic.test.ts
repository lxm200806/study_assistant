import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  buildWechatOaTextReply,
  parseWechatOaXml,
  resolveWechatOaAutoReply,
  subscribeScene,
  summarizeWechatOaContent,
  verifyWechatOaSignature,
  WECHAT_OA_CLICK_REPLIES,
  WECHAT_OA_CONTACT_TEXT,
  WECHAT_OA_FEEDBACK_TEXT,
  WECHAT_OA_MENU_KEY_CONTACT,
  WECHAT_OA_MENU_KEY_FEEDBACK,
  WECHAT_OA_TEXT_ACK,
  WECHAT_OA_WELCOME_TEXT,
  wechatOaDedupeKey
} from './wechat-oa-logic'

function sign(token: string, timestamp: string, nonce: string): string {
  return createHash('sha1').update([token, timestamp, nonce].sort().join('')).digest('hex')
}

function inboundXml(fields: {
  from?: string
  to?: string
  createTime?: number
  msgType: string
  content?: string
  msgId?: string
  event?: string
  eventKey?: string
}): string {
  const lines = [
    '<xml>',
    `<ToUserName><![CDATA[${fields.to ?? 'gh_123'}]]></ToUserName>`,
    `<FromUserName><![CDATA[${fields.from ?? 'o_user_1'}]]></FromUserName>`,
    `<CreateTime>${fields.createTime ?? 1700000000}</CreateTime>`,
    `<MsgType><![CDATA[${fields.msgType}]]></MsgType>`
  ]
  if (fields.content !== undefined) lines.push(`<Content><![CDATA[${fields.content}]]></Content>`)
  if (fields.msgId !== undefined) lines.push(`<MsgId>${fields.msgId}</MsgId>`)
  if (fields.event !== undefined) lines.push(`<Event><![CDATA[${fields.event}]]></Event>`)
  if (fields.eventKey !== undefined) lines.push(`<EventKey><![CDATA[${fields.eventKey}]]></EventKey>`)
  lines.push('</xml>')
  return lines.join('\n')
}

describe('wechat oa signature', () => {
  it('verifies sha1 over sorted token/timestamp/nonce', () => {
    const token = 'my-token'
    const timestamp = '1700000000'
    const nonce = 'nonce-1'
    const signature = sign(token, timestamp, nonce)
    expect(verifyWechatOaSignature({ token, timestamp, nonce, signature })).toBe(true)
    expect(verifyWechatOaSignature({ token, timestamp, nonce, signature: 'f'.repeat(40) })).toBe(false)
    expect(verifyWechatOaSignature({ token, timestamp, nonce, signature: '' })).toBe(false)
    expect(verifyWechatOaSignature({ token: '', timestamp, nonce, signature })).toBe(false)
  })
})

describe('wechat oa xml parsing', () => {
  it('parses text messages with CDATA fields', () => {
    const xml = inboundXml({ msgType: 'text', content: '你好 <知语>', msgId: '9876543210' })
    const message = parseWechatOaXml(xml)
    expect(message).toMatchObject({
      toUserName: 'gh_123',
      fromUserName: 'o_user_1',
      createTime: 1700000000,
      msgType: 'text',
      content: '你好 <知语>',
      msgId: '9876543210',
      event: ''
    })
  })

  it('parses subscribe events and extracts EventKey', () => {
    const xml = inboundXml({
      msgType: 'event',
      event: 'subscribe',
      eventKey: 'qrscene_channel_a'
    })
    const message = parseWechatOaXml(xml)
    expect(message?.msgType).toBe('event')
    expect(message?.event).toBe('subscribe')
    expect(message?.eventKey).toBe('qrscene_channel_a')
  })

  it('decodes plain (non-CDATA) values and rejects invalid xml', () => {
    const xml =
      '<xml><ToUserName>gh_1</ToUserName><FromUserName>o_1</FromUserName>' +
      '<CreateTime>123</CreateTime><MsgType>text</MsgType><Content>a &amp; b</Content></xml>'
    expect(parseWechatOaXml(xml)?.content).toBe('a & b')
    expect(parseWechatOaXml('')).toBeNull()
    expect(parseWechatOaXml('<xml><FromUserName>o_1</FromUserName></xml>')).toBeNull()
    expect(parseWechatOaXml('not xml')).toBeNull()
  })
})

describe('wechat oa reply builder', () => {
  it('swaps to/from users and wraps content in CDATA', () => {
    const xml = buildWechatOaTextReply({
      toUser: 'o_user_1',
      fromUser: 'gh_123',
      content: 'hello ]]> world',
      createTime: 1700000000
    })
    expect(xml).toContain('<ToUserName><![CDATA[o_user_1]]></ToUserName>')
    expect(xml).toContain('<FromUserName><![CDATA[gh_123]]></FromUserName>')
    expect(xml).toContain('<CreateTime>1700000000</CreateTime>')
    expect(xml).toContain('<MsgType><![CDATA[text]]></MsgType>')
    expect(xml).toContain('<Content><![CDATA[hello ]]]]><![CDATA[> world]]></Content>')
  })
})

describe('wechat oa auto replies', () => {
  it('returns welcome text on subscribe', () => {
    const message = parseWechatOaXml(inboundXml({ msgType: 'event', event: 'subscribe' }))
    expect(message).not.toBeNull()
    expect(resolveWechatOaAutoReply(message!)).toBe(WECHAT_OA_WELCOME_TEXT)
    expect(WECHAT_OA_WELCOME_TEXT).toContain('欢迎关注知语观己')
    expect(WECHAT_OA_WELCOME_TEXT).toContain('联系客服')
  })

  it('maps menu click keys to replies and ignores unknown keys', () => {
    const contact = parseWechatOaXml(
      inboundXml({ msgType: 'event', event: 'CLICK', eventKey: WECHAT_OA_MENU_KEY_CONTACT })
    )
    expect(resolveWechatOaAutoReply(contact!)).toBe(WECHAT_OA_CONTACT_TEXT)
    const feedback = parseWechatOaXml(
      inboundXml({ msgType: 'event', event: 'CLICK', eventKey: WECHAT_OA_MENU_KEY_FEEDBACK })
    )
    expect(resolveWechatOaAutoReply(feedback!)).toBe(WECHAT_OA_FEEDBACK_TEXT)
    const unknown = parseWechatOaXml(inboundXml({ msgType: 'event', event: 'CLICK', eventKey: 'other' }))
    expect(resolveWechatOaAutoReply(unknown!)).toBeNull()
    expect(WECHAT_OA_CLICK_REPLIES[WECHAT_OA_MENU_KEY_CONTACT]).toBe(WECHAT_OA_CONTACT_TEXT)
  })

  it('acks text and media messages, stays silent for unsubscribe and other events', () => {
    const text = parseWechatOaXml(inboundXml({ msgType: 'text', content: '在吗', msgId: '1' }))
    expect(resolveWechatOaAutoReply(text!)).toBe(WECHAT_OA_TEXT_ACK)
    const image = parseWechatOaXml(inboundXml({ msgType: 'image', msgId: '2' }))
    expect(resolveWechatOaAutoReply(image!)).toBe(WECHAT_OA_TEXT_ACK)
    const voice = parseWechatOaXml(inboundXml({ msgType: 'voice', msgId: '3' }))
    expect(resolveWechatOaAutoReply(voice!)).toBe(WECHAT_OA_TEXT_ACK)
    const unsubscribe = parseWechatOaXml(inboundXml({ msgType: 'event', event: 'unsubscribe' }))
    expect(resolveWechatOaAutoReply(unsubscribe!)).toBeNull()
    const view = parseWechatOaXml(inboundXml({ msgType: 'event', event: 'VIEW', eventKey: 'x' }))
    expect(resolveWechatOaAutoReply(view!)).toBeNull()
  })
})

describe('wechat oa message summaries and dedupe keys', () => {
  it('extracts subscribe scene from qrscene EventKey', () => {
    expect(subscribeScene('qrscene_poster_a')).toBe('poster_a')
    expect(subscribeScene('qrscene_')).toBe('')
    expect(subscribeScene('')).toBe('')
    expect(subscribeScene('direct')).toBe('')
  })

  it('summarizes events and media as readable placeholders', () => {
    const subscribe = parseWechatOaXml(
      inboundXml({ msgType: 'event', event: 'subscribe', eventKey: 'qrscene_channel_a' })
    )
    expect(summarizeWechatOaContent(subscribe!)).toEqual({
      msgType: 'event',
      content: '关注公众号（来源：channel_a）'
    })
    const plainSubscribe = parseWechatOaXml(inboundXml({ msgType: 'event', event: 'subscribe' }))
    expect(summarizeWechatOaContent(plainSubscribe!).content).toBe('关注公众号')
    const unsubscribe = parseWechatOaXml(inboundXml({ msgType: 'event', event: 'unsubscribe' }))
    expect(summarizeWechatOaContent(unsubscribe!).content).toBe('取消关注')
    const click = parseWechatOaXml(
      inboundXml({ msgType: 'event', event: 'CLICK', eventKey: WECHAT_OA_MENU_KEY_CONTACT })
    )
    expect(summarizeWechatOaContent(click!).content).toBe(`点击菜单：${WECHAT_OA_MENU_KEY_CONTACT}`)
    expect(summarizeWechatOaContent(parseWechatOaXml(inboundXml({ msgType: 'image', msgId: '9' }))!)).toEqual({
      msgType: 'image',
      content: '[图片]'
    })
    expect(summarizeWechatOaContent(parseWechatOaXml(inboundXml({ msgType: 'video', msgId: '10' }))!)).toEqual({
      msgType: 'video',
      content: '[视频]'
    })
    const voiceXml =
      '<xml><ToUserName>gh_1</ToUserName><FromUserName>o_1</FromUserName><CreateTime>1</CreateTime>' +
      '<MsgType><![CDATA[voice]]></MsgType><Recognition><![CDATA[我要反馈问题]]></Recognition></xml>'
    expect(summarizeWechatOaContent(parseWechatOaXml(voiceXml)!).content).toBe('[语音] 我要反馈问题')
  })

  it('uses MsgId for messages and deterministic keys for events', () => {
    const text = parseWechatOaXml(inboundXml({ msgType: 'text', content: 'hi', msgId: '12345' }))
    expect(wechatOaDedupeKey(text!)).toBe('msg:12345')
    const event = parseWechatOaXml(
      inboundXml({ msgType: 'event', event: 'subscribe', eventKey: 'qrscene_a', createTime: 1700000001 })
    )
    expect(wechatOaDedupeKey(event!)).toBe('evt:o_user_1:1700000001:event:subscribe:qrscene_a')
  })
})
