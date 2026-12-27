import { describe, expect, it } from 'vitest'
import {
  adminDashboardQuerySchema,
  adminFeedbackPatchBodySchema,
  adminFinanceQuerySchema,
  adminMergeBodySchema,
  adminRefundOrderBodySchema,
  adminSettingsPutBodySchema,
  adminUserPatchBodySchema,
  adminUserSessionsQuerySchema,
  adminWechatBillBodySchema,
  adminWechatOaConversationQuerySchema,
  adminWechatOaMessagesQuerySchema,
  adminWechatOaReplyBodySchema,
  feedbackCreateBodySchema
} from './schemas'

describe('管理后台扩展 schema', () => {
  it('退款/合并要求管理员密码，并校验两步验证码格式', () => {
    expect(adminRefundOrderBodySchema.safeParse({ password: 'secret' }).success).toBe(true)
    expect(
      adminRefundOrderBodySchema.safeParse({ password: 'secret', code: '123456' }).success
    ).toBe(true)
    expect(
      adminRefundOrderBodySchema.safeParse({ password: 'secret', code: '123' }).success
    ).toBe(false)
    expect(adminRefundOrderBodySchema.safeParse({ password: '' }).success).toBe(false)

    expect(
      adminMergeBodySchema.safeParse({ sourceUserId: 'a', targetUserId: 'b', password: 'p' })
        .success
    ).toBe(true)
    expect(
      adminMergeBodySchema.safeParse({ sourceUserId: 'a', targetUserId: 'b', password: '' }).success
    ).toBe(false)
  })

  it('用户 patch 支持风控字段但拒绝空对象', () => {
    expect(adminUserPatchBodySchema.safeParse({}).success).toBe(false)
    expect(adminUserPatchBodySchema.safeParse({ disabled: true }).success).toBe(true)
    expect(
      adminUserPatchBodySchema.safeParse({ disabled: true, disabledReason: '违规' }).success
    ).toBe(true)
    expect(adminUserPatchBodySchema.safeParse({ phone: '13800138000' }).success).toBe(true)
    expect(adminUserPatchBodySchema.safeParse({ phone: null }).success).toBe(true)
    expect(adminUserPatchBodySchema.safeParse({ phone: '12345' }).success).toBe(false)
    expect(adminUserPatchBodySchema.safeParse({ adminRole: 'finance' }).success).toBe(true)
    expect(adminUserPatchBodySchema.safeParse({ adminRole: null }).success).toBe(true)
    expect(adminUserPatchBodySchema.safeParse({ adminRole: 'boss' }).success).toBe(false)
  })

  it('看板/财务/账单/会话查询参数有默认值与边界', () => {
    expect(adminDashboardQuerySchema.parse({})).toEqual({ days: 7 })
    expect(adminDashboardQuerySchema.safeParse({ days: '30' }).success).toBe(true)
    expect(adminDashboardQuerySchema.safeParse({ days: '91' }).success).toBe(false)
    expect(adminFinanceQuerySchema.safeParse({ from: '2026-12-01', to: '2026-12-31' }).success).toBe(
      true
    )
    expect(adminFinanceQuerySchema.safeParse({ from: '2026/12/01' }).success).toBe(false)
    expect(adminUserSessionsQuerySchema.parse({})).toEqual({ page: 1, limit: 50 })
    expect(adminWechatBillBodySchema.parse({ content: 'abc' })).toEqual({
      filename: '',
      kind: 'auto',
      content: 'abc'
    })
    expect(adminWechatBillBodySchema.safeParse({ content: '' }).success).toBe(false)
  })

  it('设置接口支持公告和功能开关，并限制开关数量', () => {
    expect(adminSettingsPutBodySchema.safeParse({ announcement: '维护通知' }).success).toBe(true)
    expect(
      adminSettingsPutBodySchema.safeParse({ featureFlags: { chat: false, new_flag: true } }).success
    ).toBe(true)
    expect(adminSettingsPutBodySchema.safeParse({ featureFlags: { chat: 'no' } }).success).toBe(false)
    const tooMany = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`f${i}`, true]))
    expect(adminSettingsPutBodySchema.safeParse({ featureFlags: tooMany }).success).toBe(false)
    expect(adminSettingsPutBodySchema.safeParse({}).success).toBe(false)
  })

  it('反馈 schema 校验分类、内容和状态', () => {
    expect(
      feedbackCreateBodySchema.safeParse({ content: '有个问题' }).success
    ).toBe(true)
    expect(feedbackCreateBodySchema.safeParse({ category: 'bug', content: '闪退' }).success).toBe(
      true
    )
    expect(feedbackCreateBodySchema.safeParse({ category: 'unknown', content: 'x' }).success).toBe(
      false
    )
    expect(feedbackCreateBodySchema.safeParse({ content: '' }).success).toBe(false)
    expect(adminFeedbackPatchBodySchema.safeParse({ status: 'resolved' }).success).toBe(true)
    expect(adminFeedbackPatchBodySchema.safeParse({}).success).toBe(false)
  })

  it('服务号客服消息 schema 校验 openid 与回复内容', () => {
    expect(adminWechatOaConversationQuerySchema.safeParse({}).success).toBe(true)
    expect(adminWechatOaConversationQuerySchema.parse({}).limit).toBe(20)
    expect(adminWechatOaMessagesQuerySchema.safeParse({ openid: 'oUser_123456' }).success).toBe(true)
    expect(adminWechatOaMessagesQuerySchema.safeParse({ openid: 'bad openid' }).success).toBe(false)
    expect(adminWechatOaMessagesQuerySchema.safeParse({}).success).toBe(false)
    expect(
      adminWechatOaReplyBodySchema.safeParse({ openid: 'oUser_123456', content: ' 已处理 ' }).success
    ).toBe(true)
    expect(
      adminWechatOaReplyBodySchema.parse({ openid: 'oUser_123456', content: ' 已处理 ' }).content
    ).toBe('已处理')
    expect(
      adminWechatOaReplyBodySchema.safeParse({ openid: 'oUser_123456', content: '   ' }).success
    ).toBe(false)
    expect(
      adminWechatOaReplyBodySchema.safeParse({ openid: 'oUser_123456', content: 'x'.repeat(1001) })
        .success
    ).toBe(false)
  })
})
