import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const prismaMock = vi.hoisted(() => ({
  wechatOaMessage: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    groupBy: vi.fn(),
    count: vi.fn(),
    updateMany: vi.fn(),
    create: vi.fn()
  },
  wechatOaFollower: { findMany: vi.fn(), findUnique: vi.fn() },
  user: { findMany: vi.fn(), findUnique: vi.fn() }
}))

const sendCustomTextMock = vi.hoisted(() => vi.fn())

vi.mock('../prisma/client', () => ({ default: prismaMock }))
vi.mock('./wechat-oa.service', async importOriginal => {
  const actual = await importOriginal<typeof import('./wechat-oa.service')>()
  return { ...actual, sendWechatOaCustomText: sendCustomTextMock }
})

import {
  getWechatOaConversation,
  listWechatOaConversations,
  mapWechatOaLinkedUser,
  replyWechatOaConversation
} from './wechat-oa-admin.service'
import { WechatOaError } from './wechat-oa.service'

const userRow = {
  id: 'u1',
  username: 'parent1',
  displayName: '小明妈妈',
  phone: '13800138000',
  wxOaOpenId: 'o_user_1',
  wxNickname: '微信昵称',
  wxAvatarUrl: '',
  plan: 'free',
  isGuest: false,
  disabledAt: null
}

const messageRow = {
  id: 'm1',
  openid: 'o_user_1',
  direction: 'in',
  msgType: 'text',
  dedupeKey: 'msg:1',
  event: '',
  eventKey: '',
  content: '登录不上',
  repliedBy: null,
  readAt: null,
  createdAt: new Date('2026-12-27T00:00:00Z')
}

beforeEach(() => {
  vi.clearAllMocks()
  prismaMock.wechatOaMessage.updateMany.mockResolvedValue({ count: 1 })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('wechat oa linked user mapping', () => {
  it('returns null for missing users and fills defaults', () => {
    expect(mapWechatOaLinkedUser(null)).toBeNull()
    expect(mapWechatOaLinkedUser(userRow)).toEqual({
      id: 'u1',
      username: 'parent1',
      displayName: '小明妈妈',
      phone: '13800138000',
      wxNickname: '微信昵称',
      wxAvatarUrl: '',
      plan: 'free',
      isGuest: false,
      disabled: false
    })
    expect(
      mapWechatOaLinkedUser({ ...userRow, displayName: null, phone: null, wxNickname: null, disabledAt: new Date() })
    ).toMatchObject({ displayName: 'parent1', phone: '', wxNickname: '', disabled: true })
  })
})

describe('wechat oa conversation list', () => {
  it('lists conversations with linked account, last message and unread count', async () => {
    const groupedAt = new Date('2026-12-27T00:00:00Z')
    prismaMock.wechatOaMessage.groupBy
      .mockResolvedValueOnce([{ openid: 'o_user_1', _max: { createdAt: groupedAt } }])
      .mockResolvedValueOnce([{ openid: 'o_user_1' }, { openid: 'o_user_2' }])
      .mockResolvedValueOnce([{ openid: 'o_user_1', _count: { _all: 2 } }])
    prismaMock.wechatOaMessage.count.mockResolvedValueOnce(3)
    prismaMock.wechatOaMessage.findFirst.mockResolvedValueOnce(messageRow)
    prismaMock.user.findMany.mockResolvedValueOnce([userRow])
    prismaMock.wechatOaFollower.findMany.mockResolvedValueOnce([
      { openid: 'o_user_1', subscribed: true, scene: 'poster_a', subscribedAt: groupedAt, unsubscribedAt: null }
    ])

    const result = await listWechatOaConversations({ page: 1, limit: 20 })
    expect(result.total).toBe(2)
    expect(result.unreadTotal).toBe(3)
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({
      openid: 'o_user_1',
      subscribed: true,
      followerKnown: true,
      scene: 'poster_a',
      unreadCount: 2,
      linkedUser: expect.objectContaining({ id: 'u1', displayName: '小明妈妈' }),
      lastMessage: expect.objectContaining({ direction: 'in', content: '登录不上' })
    })
  })

  it('returns empty when search has no candidates', async () => {
    prismaMock.wechatOaMessage.findMany.mockResolvedValueOnce([])
    prismaMock.wechatOaFollower.findMany.mockResolvedValueOnce([])
    prismaMock.user.findMany.mockResolvedValueOnce([])

    const result = await listWechatOaConversations({ q: '不存在关键字' })
    expect(result).toEqual({ total: 0, page: 1, limit: 20, unreadTotal: 0, items: [] })
    expect(prismaMock.wechatOaMessage.groupBy).not.toHaveBeenCalled()
  })
})

describe('wechat oa conversation detail', () => {
  it('returns messages in chronological order, marks read and checks 48h reply window', async () => {
    const later = { ...messageRow, id: 'm2', content: '还是不行', createdAt: new Date('2026-12-27T00:30:00Z') }
    prismaMock.wechatOaMessage.findMany.mockResolvedValueOnce([later, messageRow])
    prismaMock.user.findUnique.mockResolvedValueOnce(userRow)
    prismaMock.wechatOaFollower.findUnique.mockResolvedValueOnce({
      openid: 'o_user_1',
      subscribed: true,
      scene: '',
      subscribedAt: new Date('2026-12-01T00:00:00Z'),
      unsubscribedAt: null
    })
    prismaMock.wechatOaMessage.findFirst.mockResolvedValueOnce(later)

    const now = new Date('2026-12-27T01:00:00Z')
    const result = await getWechatOaConversation({ openid: 'o_user_1' }, now)
    expect(result.messages.map(item => item.id)).toEqual(['m1', 'm2'])
    expect(result.canReply).toBe(true)
    expect(result.lastInboundAt).toEqual(later.createdAt)
    expect(result.replyWindowExpiresAt).toEqual(new Date('2026-12-29T00:30:00Z'))
    expect(result.user).toMatchObject({ id: 'u1' })
    expect(result.follower).toMatchObject({ subscribed: true, scene: '' })
    expect(prismaMock.wechatOaMessage.updateMany).toHaveBeenCalledWith({
      where: { openid: 'o_user_1', direction: 'in', readAt: null },
      data: { readAt: now }
    })
  })

  it('disallows replying after 48 hours without inbound messages', async () => {
    prismaMock.wechatOaMessage.findMany.mockResolvedValueOnce([])
    prismaMock.user.findUnique.mockResolvedValueOnce(null)
    prismaMock.wechatOaFollower.findUnique.mockResolvedValueOnce(null)
    prismaMock.wechatOaMessage.findFirst.mockResolvedValueOnce({
      ...messageRow,
      createdAt: new Date('2026-12-20T00:00:00Z')
    })

    const result = await getWechatOaConversation(
      { openid: 'o_user_1' },
      new Date('2026-12-27T01:00:00Z')
    )
    expect(result.canReply).toBe(false)
    expect(result.user).toBeNull()
    expect(result.follower).toBeNull()
    expect(result.messages).toEqual([])
  })
})

describe('wechat oa admin reply', () => {
  it('sends custom text and records the outbound message', async () => {
    sendCustomTextMock.mockResolvedValueOnce(undefined)
    prismaMock.wechatOaMessage.create.mockResolvedValueOnce({
      ...messageRow,
      id: 'out1',
      direction: 'out',
      content: '已处理，请重试',
      repliedBy: 'admin-1'
    })

    const result = await replyWechatOaConversation({
      openid: 'o_user_1',
      content: ' 已处理，请重试 ',
      actorId: 'admin-1'
    })
    expect(sendCustomTextMock).toHaveBeenCalledWith('o_user_1', '已处理，请重试')
    expect(prismaMock.wechatOaMessage.create).toHaveBeenCalledWith({
      data: {
        openid: 'o_user_1',
        direction: 'out',
        msgType: 'text',
        content: '已处理，请重试',
        repliedBy: 'admin-1'
      }
    })
    expect(result).toMatchObject({ id: 'out1', direction: 'out', repliedBy: 'admin-1' })
  })

  it('rejects empty content and propagates WeChat errors', async () => {
    await expect(
      replyWechatOaConversation({ openid: 'o_user_1', content: '   ' })
    ).rejects.toMatchObject({ code: 'WECHAT_OA_EMPTY_REPLY', status: 400 })
    expect(sendCustomTextMock).not.toHaveBeenCalled()

    sendCustomTextMock.mockRejectedValueOnce(
      new WechatOaError('已超过 48 小时可回复时间', 'WECHAT_OA_REPLY_WINDOW_EXPIRED', 400)
    )
    await expect(
      replyWechatOaConversation({ openid: 'o_user_1', content: '在吗' })
    ).rejects.toMatchObject({ code: 'WECHAT_OA_REPLY_WINDOW_EXPIRED' })
    expect(prismaMock.wechatOaMessage.create).not.toHaveBeenCalled()
  })
})
