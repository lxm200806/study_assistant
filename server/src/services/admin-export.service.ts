import prisma from '../prisma/client'
import { addDaysToKey, todayKey } from '../utils/date-key'
import { toCsv, yuanText } from '../utils/csv'
import { buildAdminOrderOrderBy, buildAdminOrderWhere } from './admin-orders.service'
import { getFinanceReconciliation } from './admin-finance.service'

const EXPORT_LIMIT = 10_000

function iso(value?: Date | null): string {
  return value ? value.toISOString() : ''
}

function loginSourceLabel(code?: string | null): string {
  if (code === 'mp') return '微信小程序'
  if (code === 'oa') return '微信内网页（公众号）'
  if (code === 'web') return '电脑网页（微信扫码）'
  if (code === 'mobile_web') return '手机网页（账号密码）'
  if (code === 'desktop_web') return '电脑网页（账号密码）'
  if (code === 'phone_mobile') return '手机网页（手机号验证码）'
  if (code === 'phone_desktop') return '电脑网页（手机号验证码）'
  if (code === 'account_merge') return '账号合并（切换保留）'
  return code || ''
}

export async function exportOrdersCsv(input: { q?: string; status?: string; sort?: string }) {
  const rows = await prisma.paymentOrder.findMany({
    where: buildAdminOrderWhere(input),
    orderBy: buildAdminOrderOrderBy(input.sort),
    take: EXPORT_LIMIT,
    include: {
      user: {
        select: {
          username: true,
          displayName: true,
          wxNickname: true,
          phone: true,
          isGuest: true
        }
      },
      plan: { select: { name: true } }
    }
  })
  const content = toCsv(
    [
      '订单号',
      '下单时间',
      '支付时间',
      '状态',
      '支付提供方',
      '支付渠道',
      '套餐编码',
      '套餐名称',
      '订单金额(元)',
      '已退款(元)',
      '剩余可退(元)',
      '用户名',
      '昵称',
      '手机号',
      '是否未绑定手机号',
      '商户订单号',
      '微信支付单号'
    ],
    rows.map(row => [
      row.id,
      iso(row.createdAt),
      iso(row.paidAt),
      row.status,
      row.provider,
      row.channel || '',
      row.planCode,
      row.plan.name,
      yuanText(row.amountCents),
      yuanText(row.refundedCents),
      yuanText(Math.max(0, row.amountCents - row.refundedCents)),
      row.user.username,
      row.user.displayName || row.user.wxNickname || row.user.username,
      row.user.phone || '',
      row.user.isGuest ? '是' : '否',
      row.outTradeNo || '',
      row.providerOrderId || ''
    ])
  )
  return { filename: `orders-${todayKey()}.csv`, content, count: rows.length }
}

export async function exportUsersCsv(input: { q?: string; sort?: string }) {
  const query = String(input.q || '').trim()
  const where = query
    ? {
        OR: [
          { username: { contains: query, mode: 'insensitive' as const } },
          { displayName: { contains: query, mode: 'insensitive' as const } },
          { phone: { contains: query, mode: 'insensitive' as const } },
          { wxNickname: { contains: query, mode: 'insensitive' as const } }
        ]
      }
    : {}
  const orderBy =
    input.sort === 'recent_register'
      ? [{ createdAt: 'desc' as const }]
      : input.sort === 'recent_payment'
        ? [
            { lastPaidAt: { sort: 'desc' as const, nulls: 'last' as const } },
            { createdAt: 'desc' as const }
          ]
        : [
            { lastLoginAt: { sort: 'desc' as const, nulls: 'last' as const } },
            { createdAt: 'desc' as const }
          ]
  const rows = await prisma.user.findMany({
    where,
    orderBy,
    take: EXPORT_LIMIT,
    select: {
      id: true,
      username: true,
      displayName: true,
      wxNickname: true,
      phone: true,
      isGuest: true,
      plan: true,
      zhidou: true,
      isAdmin: true,
      adminRole: true,
      createdAt: true,
      lastLoginAt: true,
      lastLoginSource: true,
      lastPaidAt: true,
      disabledAt: true,
      disabledReason: true,
      mergedIntoId: true,
      adminNote: true,
      tags: true,
      wxOpenId: true,
      wxOaOpenId: true,
      wxWebOpenId: true,
      wxUnionId: true,
      learners: { where: { archivedAt: null }, select: { name: true } }
    }
  })
  const content = toCsv(
    [
      '用户ID',
      '用户名',
      '昵称',
      '微信昵称',
      '手机号',
      '是否未绑定手机号',
      '套餐',
      '知豆',
      '学习者',
      '角色',
      '注册时间',
      '最近登录时间',
      '最近登录来源',
      '最近支付时间',
      '是否禁用',
      '禁用原因',
      '管理员角色',
      '合并到',
      '标签',
      '备注',
      '小程序openid',
      '公众号openid',
      '网站应用openid',
      'UnionID'
    ],
    rows.map(row => [
      row.id,
      row.username,
      row.displayName || row.wxNickname || row.username,
      row.wxNickname || '',
      row.phone || '',
      row.isGuest ? '是' : '否',
      row.plan,
      row.zhidou,
      row.learners.map(item => item.name).join('、'),
      row.isAdmin ? row.adminRole : '普通用户',
      iso(row.createdAt),
      iso(row.lastLoginAt),
      loginSourceLabel(row.lastLoginSource),
      iso(row.lastPaidAt),
      row.disabledAt ? '是' : '否',
      row.disabledReason || '',
      row.isAdmin ? row.adminRole : '',
      row.mergedIntoId || '',
      row.tags || '',
      row.adminNote || '',
      row.wxOpenId || '',
      row.wxOaOpenId || '',
      row.wxWebOpenId || '',
      row.wxUnionId || ''
    ])
  )
  return { filename: `users-${todayKey()}.csv`, content, count: rows.length }
}

export async function exportRevenueCsv(daysInput = 30) {
  const days = Math.min(366, Math.max(1, Math.trunc(Number(daysInput) || 30)))
  const today = todayKey()
  const data = await getFinanceReconciliation({
    from: addDaysToKey(today, -(days - 1)),
    to: today
  })
  const content = toCsv(
    ['日期', '支付订单数', '实付金额(元)', '已退款(元)', '退款处理中(元)', '净收入(元)'],
    data.daily.map(row => [
      row.date,
      row.paidOrders,
      yuanText(row.paidAmountCents),
      yuanText(row.refundedCents),
      yuanText(row.processingRefundCents),
      yuanText(row.netCents)
    ])
  )
  return {
    filename: `revenue-${data.range.from}_${data.range.to}.csv`,
    content,
    count: data.daily.length
  }
}
