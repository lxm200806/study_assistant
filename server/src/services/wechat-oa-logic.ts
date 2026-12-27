import { createHash, timingSafeEqual } from 'node:crypto'

/**
 * 服务号（公众号）消息回调的纯逻辑：验签、XML 解析/构造、自动回复与去重键。
 * 不依赖 Prisma 或网络，便于单测；编排与外部请求在 wechat-oa.service.ts。
 */

export const WECHAT_OA_MENU_KEY_CONTACT = 'contact_service'
export const WECHAT_OA_MENU_KEY_FEEDBACK = 'feedback'

/** 用户关注公众号时返回的介绍。 */
export const WECHAT_OA_WELCOME_TEXT = [
  '欢迎关注知语观己。',
  '',
  '知语观己是面向中小学生和自主英语学习者的词汇学习工具：每次练习都会被记录，按记忆曲线安排复习，在单词图谱里看见哪些词已经掌握、哪些还薄弱。',
  '',
  '点击底部「开始学习 → 网页版学习」，在微信里即可打开使用。',
  '使用中遇到问题，可以看「帮助说明」；需要人工协助，点「联系合作 → 联系客服」直接在这里留言，一般 1 个工作日内回复。'
].join('\n')

export const WECHAT_OA_CONTACT_TEXT =
  '请直接在这里发送您遇到的问题（可附截图），并尽量说明账号、操作步骤或订单信息。我们一般会在 1 个工作日内回复。'

export const WECHAT_OA_FEEDBACK_TEXT =
  '请直接在这里留言描述问题或建议，我们会记录并回复；也可以在网页版「我的 → 意见反馈」里提交并查看处理进度。'

export const WECHAT_OA_TEXT_ACK =
  '已收到您的消息，我们一般会在 1 个工作日内回复。如需补充说明，可以直接继续留言。'

/** 菜单 click 事件 key → 自动回复文本。 */
export const WECHAT_OA_CLICK_REPLIES: Record<string, string> = {
  [WECHAT_OA_MENU_KEY_CONTACT]: WECHAT_OA_CONTACT_TEXT,
  [WECHAT_OA_MENU_KEY_FEEDBACK]: WECHAT_OA_FEEDBACK_TEXT
}

export interface WechatOaWebhookQuery {
  signature?: string
  timestamp?: string
  nonce?: string
  echostr?: string
}

export function verifyWechatOaSignature(input: {
  token: string
  signature: string
  timestamp: string
  nonce: string
}): boolean {
  const token = String(input.token || '').trim()
  const signature = String(input.signature || '').trim()
  const timestamp = String(input.timestamp || '').trim()
  const nonce = String(input.nonce || '').trim()
  if (!token || !signature || !timestamp || !nonce) return false
  const expected = createHash('sha1').update([token, timestamp, nonce].sort().join('')).digest('hex')
  if (expected.length !== signature.length) return false
  try {
    return timingSafeEqual(Buffer.from(expected), Buffer.from(signature))
  } catch (_) {
    return false
  }
}

export interface WechatOaInboundMessage {
  /** 公众号原始 ID（gh_ 开头） */
  toUserName: string
  /** 关注者 openid（与 User.wxOaOpenId 相同） */
  fromUserName: string
  createTime: number
  /** 小写：text / image / voice / video / location / link / event 等 */
  msgType: string
  content: string
  msgId: string
  /** 事件名，保持微信返回的大小写（subscribe / unsubscribe / CLICK / SCAN / VIEW） */
  event: string
  eventKey: string
  ticket: string
  mediaId: string
  picUrl: string
  recognition: string
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function extractTag(xml: string, tag: string): string {
  const pattern = new RegExp(`<${tag}>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))</${tag}>`)
  const match = pattern.exec(xml)
  if (!match) return ''
  return match[1] !== undefined ? match[1] : decodeXmlEntities(match[2] || '')
}

/** 解析微信推送的明文 XML；缺少 ToUserName/FromUserName 时返回 null。 */
export function parseWechatOaXml(xml: string): WechatOaInboundMessage | null {
  if (typeof xml !== 'string') return null
  const trimmed = xml.trim()
  if (!trimmed.startsWith('<xml') || !trimmed.includes('</xml>')) return null
  const fromUserName = extractTag(trimmed, 'FromUserName').trim()
  const toUserName = extractTag(trimmed, 'ToUserName').trim()
  if (!fromUserName || !toUserName) return null
  const createTime = Number(extractTag(trimmed, 'CreateTime')) || 0
  return {
    toUserName,
    fromUserName,
    createTime,
    msgType: extractTag(trimmed, 'MsgType').trim().toLowerCase(),
    content: extractTag(trimmed, 'Content'),
    msgId: extractTag(trimmed, 'MsgId').trim(),
    event: extractTag(trimmed, 'Event').trim(),
    eventKey: extractTag(trimmed, 'EventKey').trim(),
    ticket: extractTag(trimmed, 'Ticket').trim(),
    mediaId: extractTag(trimmed, 'MediaId').trim(),
    picUrl: extractTag(trimmed, 'PicUrl').trim(),
    recognition: extractTag(trimmed, 'Recognition').trim()
  }
}

function cdata(value: string): string {
  return `<![CDATA[${String(value).replace(/]]>/g, ']]]]><![CDATA[>')}]]>`
}

/** 构造被动回复文本消息 XML（5 秒内返回给微信）。 */
export function buildWechatOaTextReply(input: {
  /** 回复对象：入站消息的 FromUserName（用户 openid） */
  toUser: string
  /** 公众号原始 ID：入站消息的 ToUserName */
  fromUser: string
  content: string
  /** 秒级时间戳；默认当前时间 */
  createTime?: number
}): string {
  const timestamp = input.createTime ?? Math.floor(Date.now() / 1000)
  return [
    '<xml>',
    `<ToUserName>${cdata(input.toUser)}</ToUserName>`,
    `<FromUserName>${cdata(input.fromUser)}</FromUserName>`,
    `<CreateTime>${timestamp}</CreateTime>`,
    `<MsgType>${cdata('text')}</MsgType>`,
    `<Content>${cdata(input.content)}</Content>`,
    '</xml>'
  ].join('')
}

/** 带参数二维码关注时 EventKey 形如 qrscene_<scene>，取出渠道场景值。 */
export function subscribeScene(eventKey: string): string {
  const key = String(eventKey || '').trim()
  if (!key.startsWith('qrscene_')) return ''
  return key.slice('qrscene_'.length).slice(0, 64)
}

/** 自动回复决策：关注欢迎语、菜单点击回复、来信自动回执；其余事件不回复。 */
export function resolveWechatOaAutoReply(message: WechatOaInboundMessage): string | null {
  if (message.msgType === 'event') {
    const event = message.event.toLowerCase()
    if (event === 'subscribe') return WECHAT_OA_WELCOME_TEXT
    if (event === 'click') return WECHAT_OA_CLICK_REPLIES[message.eventKey] ?? null
    return null
  }
  if (
    message.msgType === 'text' ||
    message.msgType === 'image' ||
    message.msgType === 'voice' ||
    message.msgType === 'video' ||
    message.msgType === 'shortvideo' ||
    message.msgType === 'location' ||
    message.msgType === 'link'
  ) {
    return WECHAT_OA_TEXT_ACK
  }
  return null
}

/** 入库展示用的消息类型与摘要（图片/语音等只存占位文本）。 */
export function summarizeWechatOaContent(message: WechatOaInboundMessage): {
  msgType: string
  content: string
} {
  if (message.msgType === 'event') {
    const event = message.event.toLowerCase()
    if (event === 'subscribe') {
      const scene = subscribeScene(message.eventKey)
      return { msgType: 'event', content: scene ? `关注公众号（来源：${scene}）` : '关注公众号' }
    }
    if (event === 'unsubscribe') return { msgType: 'event', content: '取消关注' }
    if (event === 'click') return { msgType: 'event', content: `点击菜单：${message.eventKey || '未知'}` }
    if (event === 'scan') return { msgType: 'event', content: `扫码：${message.eventKey || '未知'}` }
    return { msgType: 'event', content: `事件：${message.event || '未知'}` }
  }
  if (message.msgType === 'text') return { msgType: 'text', content: message.content.slice(0, 2000) }
  if (message.msgType === 'image') return { msgType: 'image', content: '[图片]' }
  if (message.msgType === 'voice') {
    return {
      msgType: 'voice',
      content: message.recognition ? `[语音] ${message.recognition.slice(0, 500)}` : '[语音]'
    }
  }
  if (message.msgType === 'video' || message.msgType === 'shortvideo') {
    return { msgType: 'video', content: '[视频]' }
  }
  if (message.msgType === 'location') return { msgType: 'location', content: '[位置]' }
  if (message.msgType === 'link') return { msgType: 'link', content: '[链接]' }
  return { msgType: message.msgType || 'unknown', content: message.msgType ? `[${message.msgType}]` : '[未知消息]' }
}

/** 微信重试去重键：普通消息用 MsgId；事件用 openid + 时间 + 事件 + EventKey。 */
export function wechatOaDedupeKey(message: WechatOaInboundMessage): string {
  if (message.msgType !== 'event' && message.msgId) return `msg:${message.msgId}`.slice(0, 190)
  const parts = [
    message.fromUserName,
    String(message.createTime || ''),
    message.msgType,
    message.event.toLowerCase(),
    message.eventKey
  ]
  return `evt:${parts.join(':')}`.slice(0, 190)
}
