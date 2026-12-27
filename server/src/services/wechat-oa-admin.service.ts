import { Prisma } from '@prisma/client'
import prisma from '../prisma/client'
import { sendWechatOaCustomText, WechatOaError } from './wechat-oa.service'

/** 用户最后一次互动起，微信允许客服消息接口主动回复 48 小时。 */
const REPLY_WINDOW_MS = 48 * 60 * 60 * 1000

export const WECHAT_OA_USER_SELECT = {
  id: true,
  username: true,
  displayName: true,
  phone: true,
  wxOaOpenId: true,
  wxNickname: true,
  wxAvatarUrl: true,
  plan: true,
  isGuest: true,
  disabledAt: true
} as const

interface WechatOaUserRow {
  id: string
  username: string
  displayName: string | null
  phone: string | null
  wxNickname: string | null
  wxAvatarUrl: string | null
  plan: string
  isGuest: boolean
  disabledAt: Date | null
}

export interface WechatOaLinkedUser {
  id: string
  username: string
  displayName: string
  phone: string
  wxNickname: string
  wxAvatarUrl: string
  plan: string
  isGuest: boolean
  disabled: boolean
}

export function mapWechatOaLinkedUser(user: WechatOaUserRow | null): WechatOaLinkedUser | null {
  if (!user) return null
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName || user.username,
    phone: user.phone || '',
    wxNickname: user.wxNickname || '',
    wxAvatarUrl: user.wxAvatarUrl || '',
    plan: user.plan,
    isGuest: user.isGuest,
    disabled: Boolean(user.disabledAt)
  }
}

interface WechatOaMessageRow {
  id: string
  direction: string
  msgType: string
  event: string
  eventKey: string
  content: string
  repliedBy: string | null
  readAt: Date | null
  createdAt: Date
}

export function mapWechatOaMessage(row: WechatOaMessageRow) {
  return {
    id: row.id,
    direction: row.direction,
    msgType: row.msgType,
    event: row.event,
    eventKey: row.eventKey,
    content: row.content,
    repliedBy: row.repliedBy,
    readAt: row.readAt,
    createdAt: row.createdAt
  }
}

export interface WechatOaConversationListInput {
  q?: string
  page?: number
  limit?: number
}

async function findCandidateOpenids(q: string): Promise<string[]> {
  const [messageRows, followerRows, userRows] = await Promise.all([
    prisma.wechatOaMessage.findMany({
      where: {
        OR: [
          { openid: { contains: q, mode: 'insensitive' } },
          { content: { contains: q, mode: 'insensitive' } }
        ]
      },
      select: { openid: true },
      distinct: ['openid'],
      take: 300
    }),
    prisma.wechatOaFollower.findMany({
      where: {
        OR: [
          { openid: { contains: q, mode: 'insensitive' } },
          { scene: { contains: q, mode: 'insensitive' } }
        ]
      },
      select: { openid: true },
      take: 300
    }),
    prisma.user.findMany({
      where: {
        wxOaOpenId: { not: null },
        OR: [
          { username: { contains: q, mode: 'insensitive' } },
          { displayName: { contains: q, mode: 'insensitive' } },
          { phone: { contains: q } },
          { wxNickname: { contains: q, mode: 'insensitive' } }
        ]
      },
      select: { wxOaOpenId: true },
      take: 300
    })
  ])
  const openids = new Set<string>()
  for (const row of messageRows) openids.add(row.openid)
  for (const row of followerRows) openids.add(row.openid)
  for (const row of userRows) {
    if (row.wxOaOpenId) openids.add(row.wxOaOpenId)
  }
  return [...openids]
}

/** 管理后台：服务号会话列表（按最近消息倒序，含未读数与关联账号）。 */
export async function listWechatOaConversations(input: WechatOaConversationListInput = {}) {
  const q = String(input.q || '').trim()
  const page = Math.max(1, Math.trunc(Number(input.page) || 1))
  const limit = Math.min(50, Math.max(1, Math.trunc(Number(input.limit) || 20)))
  const skip = (page - 1) * limit

  let where: Prisma.WechatOaMessageWhereInput = {}
  if (q) {
    const candidates = await findCandidateOpenids(q)
    if (candidates.length === 0) {
      return { total: 0, page, limit, unreadTotal: 0, items: [] }
    }
    where = { openid: { in: candidates } }
  }

  const [groups, allGroups, unreadTotal] = await Promise.all([
    prisma.wechatOaMessage.groupBy({
      by: ['openid'],
      where,
      _max: { createdAt: true },
      orderBy: { _max: { createdAt: 'desc' } },
      skip,
      take: limit
    }),
    prisma.wechatOaMessage.groupBy({ by: ['openid'], where }),
    prisma.wechatOaMessage.count({
      where: { direction: 'in', readAt: null, NOT: { msgType: 'event' } }
    })
  ])

  const openids = groups.map(group => group.openid)
  if (openids.length === 0) {
    return { total: allGroups.length, page, limit, unreadTotal, items: [] }
  }

  const [lastMessages, unreadGroups, users, followers] = await Promise.all([
    Promise.all(
      openids.map(openid =>
        prisma.wechatOaMessage.findFirst({ where: { openid }, orderBy: { createdAt: 'desc' } })
      )
    ),
    prisma.wechatOaMessage.groupBy({
      by: ['openid'],
      where: {
        openid: { in: openids },
        direction: 'in',
        readAt: null,
        NOT: { msgType: 'event' }
      },
      _count: { _all: true }
    }),
    prisma.user.findMany({
      where: { wxOaOpenId: { in: openids } },
      select: WECHAT_OA_USER_SELECT
    }),
    prisma.wechatOaFollower.findMany({ where: { openid: { in: openids } } })
  ])

  const userByOpenid = new Map<string, WechatOaLinkedUser>()
  for (const user of users) {
    if (user.wxOaOpenId) userByOpenid.set(user.wxOaOpenId, mapWechatOaLinkedUser(user)!)
  }
  const followerByOpenid = new Map(followers.map(follower => [follower.openid, follower]))
  const unreadByOpenid = new Map(unreadGroups.map(group => [group.openid, group._count._all]))

  const items = openids.map((openid, index) => {
    const last = lastMessages[index]
    const follower = followerByOpenid.get(openid)
    return {
      openid,
      linkedUser: userByOpenid.get(openid) ?? null,
      subscribed: follower ? follower.subscribed : true,
      followerKnown: Boolean(follower),
      scene: follower?.scene || '',
      lastMessage: last
        ? {
            direction: last.direction,
            msgType: last.msgType,
            content: last.content,
            createdAt: last.createdAt
          }
        : null,
      lastMessageAt: last?.createdAt ?? groups[index]._max.createdAt,
      unreadCount: unreadByOpenid.get(openid) ?? 0
    }
  })

  return { total: allGroups.length, page, limit, unreadTotal, items }
}

/** 管理后台：单个会话的最近消息（打开即标记已读）。 */
export async function getWechatOaConversation(
  input: { openid: string; limit?: number },
  now: Date = new Date()
) {
  const openid = String(input.openid || '').trim()
  const limit = Math.min(200, Math.max(1, Math.trunc(Number(input.limit) || 100)))
  const [rows, user, follower, lastInbound] = await Promise.all([
    prisma.wechatOaMessage.findMany({
      where: { openid },
      orderBy: { createdAt: 'desc' },
      take: limit
    }),
    prisma.user.findUnique({ where: { wxOaOpenId: openid }, select: WECHAT_OA_USER_SELECT }),
    prisma.wechatOaFollower.findUnique({ where: { openid } }),
    prisma.wechatOaMessage.findFirst({
      where: { openid, direction: 'in' },
      orderBy: { createdAt: 'desc' }
    })
  ])
  await prisma.wechatOaMessage.updateMany({
    where: { openid, direction: 'in', readAt: null },
    data: { readAt: now }
  })

  const lastInboundAt = lastInbound?.createdAt ?? null
  const replyWindowExpiresAt = lastInboundAt ? new Date(lastInboundAt.getTime() + REPLY_WINDOW_MS) : null
  const canReply = replyWindowExpiresAt != null && replyWindowExpiresAt.getTime() > now.getTime()

  return {
    openid,
    user: mapWechatOaLinkedUser(user),
    follower: follower
      ? {
          subscribed: follower.subscribed,
          scene: follower.scene,
          subscribedAt: follower.subscribedAt,
          unsubscribedAt: follower.unsubscribedAt
        }
      : null,
    canReply,
    lastInboundAt,
    replyWindowExpiresAt,
    messages: [...rows].reverse().map(mapWechatOaMessage)
  }
}

/** 管理后台：通过客服消息接口回复用户，并记录出站消息。 */
export async function replyWechatOaConversation(input: {
  openid: string
  content: string
  actorId?: string
}) {
  const openid = String(input.openid || '').trim()
  const content = String(input.content || '').trim()
  if (!openid) throw new WechatOaError('openid 不正确', 'WECHAT_OA_INVALID_OPENID', 400)
  if (!content) throw new WechatOaError('回复内容不能为空', 'WECHAT_OA_EMPTY_REPLY', 400)
  await sendWechatOaCustomText(openid, content)
  const row = await prisma.wechatOaMessage.create({
    data: {
      openid,
      direction: 'out',
      msgType: 'text',
      content,
      repliedBy: input.actorId || null
    }
  })
  return mapWechatOaMessage(row)
}
