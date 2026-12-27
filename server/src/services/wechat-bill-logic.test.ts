import { describe, expect, it } from 'vitest'
import {
  mapWechatRefundStatus,
  mapWechatTransactionStatus,
  parseWechatBill,
  parseYuanToCents
} from './wechat-bill-logic'

describe('parseYuanToCents', () => {
  it('解析普通金额、千分位与前后异常字符', () => {
    expect(parseYuanToCents('12.30')).toBe(1230)
    expect(parseYuanToCents('0.01')).toBe(1)
    expect(parseYuanToCents('`1,234.56')).toBe(123456)
    expect(parseYuanToCents('¥9.9')).toBe(990)
    expect(Number.isNaN(parseYuanToCents(''))).toBe(true)
    expect(Number.isNaN(parseYuanToCents('abc'))).toBe(true)
  })
})

describe('parseWechatBill', () => {
  it('自动识别交易账单并忽略说明行、汇总行和空行', () => {
    const content = [
      '微信支付账单明细',
      '共 2 笔',
      '交易时间,微信订单号,商户订单号,交易状态,订单金额',
      '2026-12-01 10:00:00,`4200001,`ORDER_1,SUCCESS,¥12.30',
      '2026-12-01 11:00:00,4200002,ORDER_2,REVOKED,6.00',
      '总交易单数：2',
      ''
    ].join('\n')

    const parsed = parseWechatBill(content)
    expect(parsed.kind).toBe('transactions')
    expect(parsed.records).toHaveLength(2)
    expect(parsed.records[0]).toMatchObject({
      line: 4,
      merchantNo: 'ORDER_1',
      providerNo: '4200001',
      amountCents: 1230,
      status: 'SUCCESS'
    })
    expect(parsed.records[1]).toMatchObject({
      merchantNo: 'ORDER_2',
      amountCents: 600,
      status: 'REVOKED'
    })
    expect(parsed.ignoredLines).toBeGreaterThanOrEqual(3)
    expect(parsed.warnings).toEqual([])
  })

  it('识别退款账单并优先使用商户退款单号', () => {
    const content = [
      '交易时间,微信退款单号,商户退款单号,退款状态,退款金额',
      '2026-12-02 09:00:00,5000001,R_1,退款成功,3.50',
      '2026-12-02 09:05:00,5000002,R_2,退款处理中,1.00'
    ].join('\r\n')

    const parsed = parseWechatBill(content, 'auto')
    expect(parsed.kind).toBe('refunds')
    expect(parsed.records).toHaveLength(2)
    expect(parsed.records[0]).toMatchObject({
      merchantNo: 'R_1',
      providerNo: '5000001',
      amountCents: 350,
      status: '退款成功'
    })
    expect(parsed.records[1]).toMatchObject({
      merchantNo: 'R_2',
      amountCents: 100
    })
  })

  it('兼容 BOM 前缀与带引号的字段', () => {
    const bom = String.fromCharCode(0xfeff)
    const content = `${bom}"交易时间","商户订单号","交易状态","订单金额"\n"2026-12-03 08:00:00","A,B","SUCCESS","10.00"`

    const parsed = parseWechatBill(content)
    expect(parsed.records).toHaveLength(1)
    expect(parsed.records[0]).toMatchObject({
      merchantNo: 'A,B',
      amountCents: 1000
    })
  })

  it('找不到表头时返回警告而不是抛异常', () => {
    const parsed = parseWechatBill('随便一段文本\n没有表头')
    expect(parsed.records).toEqual([])
    expect(parsed.warnings.some(item => item.includes('未找到微信账单表头'))).toBe(true)
  })

  it('金额无法解析的行被跳过并给出警告', () => {
    const content = [
      '商户订单号,微信订单号,交易状态,订单金额',
      'ORDER_1,4200001,SUCCESS,abc',
      'ORDER_2,4200002,SUCCESS,2.00'
    ].join('\n')

    const parsed = parseWechatBill(content)
    expect(parsed.records).toHaveLength(1)
    expect(parsed.records[0].merchantNo).toBe('ORDER_2')
    expect(parsed.warnings.some(item => item.includes('金额无法解析'))).toBe(true)
  })

  it('缺少金额列会跳过记录并给出警告', () => {
    const parsed = parseWechatBill('商户订单号,交易状态\nORDER_1,SUCCESS')
    expect(parsed.records).toHaveLength(0)
    expect(parsed.warnings.some(item => item.includes('缺少金额列'))).toBe(true)
    expect(parsed.warnings.some(item => item.includes('金额无法解析'))).toBe(true)
  })
})

describe('微信状态映射', () => {
  it('交易状态', () => {
    expect(mapWechatTransactionStatus('SUCCESS')).toBe('paid')
    expect(mapWechatTransactionStatus('支付成功')).toBe('paid')
    expect(mapWechatTransactionStatus('REFUND')).toBe('paid')
    expect(mapWechatTransactionStatus('REVOKED')).toBe('closed')
    expect(mapWechatTransactionStatus('CLOSED')).toBe('closed')
    expect(mapWechatTransactionStatus('NOTPAY')).toBe('unknown')
    expect(mapWechatTransactionStatus('')).toBe('unknown')
  })

  it('退款状态', () => {
    expect(mapWechatRefundStatus('SUCCESS')).toBe('succeeded')
    expect(mapWechatRefundStatus('退款成功')).toBe('succeeded')
    expect(mapWechatRefundStatus('PROCESSING')).toBe('processing')
    expect(mapWechatRefundStatus('处理中')).toBe('processing')
    expect(mapWechatRefundStatus('FAIL')).toBe('failed')
    expect(mapWechatRefundStatus('CHANGE')).toBe('failed')
    expect(mapWechatRefundStatus('退款异常')).toBe('failed')
    expect(mapWechatRefundStatus('UNKNOWN')).toBe('unknown')
  })
})
