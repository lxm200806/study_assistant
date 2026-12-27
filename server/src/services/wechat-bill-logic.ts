export type WechatBillKind = 'transactions' | 'refunds'

export interface WechatBillRecord {
  line: number
  merchantNo: string
  providerNo: string
  amountCents: number
  status: string
  tradeTime: string
  raw: Record<string, string>
}

export interface ParsedWechatBill {
  kind: WechatBillKind
  headers: string[]
  records: WechatBillRecord[]
  ignoredLines: number
  warnings: string[]
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = []
  let current = ''
  let quoted = false
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]
    if (quoted) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"'
          i += 1
        } else {
          quoted = false
        }
      } else {
        current += char
      }
      continue
    }
    if (char === '"') {
      quoted = true
    } else if (char === ',') {
      cells.push(current)
      current = ''
    } else {
      current += char
    }
  }
  cells.push(current)
  return cells.map(cell => cell.replace(/^\uFEFF/, '').trim())
}

function cleanValue(value: string | undefined): string {
  return String(value ?? '')
    .trim()
    .replace(/^`+/, '')
    .replace(/^=+/, '')
    .trim()
}

function findHeader(headers: string[], names: string[]): string {
  const lowered = headers.map(item => item.toLowerCase())
  for (const name of names) {
    const index = lowered.indexOf(name.toLowerCase())
    if (index >= 0) return headers[index]
  }
  return ''
}

export function parseYuanToCents(raw: string | undefined): number {
  const text = cleanValue(raw).replace(/[¥￥,\s]/g, '').replace(/^"|"$/g, '')
  if (!text) return Number.NaN
  const value = Number(text)
  if (!Number.isFinite(value)) return Number.NaN
  return Math.round(value * 100)
}

/** 解析微信支付交易账单 / 退款账单 CSV 文本（尽力兼容表头前的说明行和 ` 前缀）。 */
export function parseWechatBill(content: string, requestedKind?: WechatBillKind | 'auto'): ParsedWechatBill {
  const normalized = String(content || '').replace(/^\uFEFF/, '')
  const lines = normalized.split(/\r?\n/)
  const warnings: string[] = []
  let headerLineIndex = -1
  let headers: string[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const cells = parseCsvLine(lines[i])
    if (cells.includes('商户订单号') || cells.includes('商户退款单号')) {
      headerLineIndex = i
      headers = cells
      break
    }
  }
  if (headerLineIndex < 0 || headers.length === 0) {
    return {
      kind: requestedKind === 'refunds' ? 'refunds' : 'transactions',
      headers: [],
      records: [],
      ignoredLines: lines.filter(line => line.trim().length > 0).length,
      warnings: ['未找到微信账单表头（需要包含「商户订单号」或「商户退款单号」）']
    }
  }

  const hasTransactionColumns = headers.some(item => item === '交易单号' || item === '微信订单号' || item === '交易状态')
  const hasRefundColumns = headers.some(item => item === '商户退款单号' || item === '微信退款单号' || item === '退款状态')
  const kind: WechatBillKind =
    requestedKind === 'transactions' || requestedKind === 'refunds'
      ? requestedKind
      : hasRefundColumns && !hasTransactionColumns
        ? 'refunds'
        : hasRefundColumns && !headers.some(item => item === '交易状态')
          ? 'refunds'
          : 'transactions'

  const orderNoCol = findHeader(headers, ['商户订单号'])
  const transactionNoCol = findHeader(headers, ['微信订单号', '交易单号'])
  const refundNoCol = findHeader(headers, ['商户退款单号'])
  const providerRefundNoCol = findHeader(headers, ['微信退款单号'])
  const statusCol = findHeader(
    headers,
    kind === 'refunds' ? ['退款状态', '交易状态'] : ['交易状态', '退款状态']
  )
  const timeCol = findHeader(headers, ['交易时间', '申请时间', '退款时间'])
  const amountCol = findHeader(
    headers,
    kind === 'refunds'
      ? ['退款金额', '申请退款金额', '订单金额']
      : ['订单金额', '应结订单金额', '交易金额']
  )
  if (!amountCol) {
    warnings.push('账单缺少金额列，无法核对金额')
  }

  const records: WechatBillRecord[] = []
  let ignoredLines = headerLineIndex
  for (let i = headerLineIndex + 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line || !line.trim()) {
      ignoredLines += 1
      continue
    }
    const cells = parseCsvLine(line)
    if (cells.length < 2 || /^[-=]+$/.test(cells[0])) {
      ignoredLines += 1
      continue
    }
    const raw: Record<string, string> = {}
    headers.forEach((header, index) => {
      raw[header] = cleanValue(cells[index])
    })
    if (cells.some(cell => cell.startsWith('总交易单数') || cell.includes('总交易单数') || cell.startsWith('总退款金额'))) {
      ignoredLines += 1
      continue
    }
    const merchantNo =
      kind === 'refunds'
        ? cleanValue(raw[refundNoCol]) || cleanValue(raw[orderNoCol])
        : cleanValue(raw[orderNoCol])
    const providerNo =
      kind === 'refunds'
        ? cleanValue(raw[providerRefundNoCol]) || cleanValue(raw[transactionNoCol])
        : cleanValue(raw[transactionNoCol])
    if (!merchantNo && !providerNo) {
      ignoredLines += 1
      continue
    }
    const amountCents = amountCol ? parseYuanToCents(raw[amountCol]) : Number.NaN
    if (!Number.isFinite(amountCents)) {
      ignoredLines += 1
      warnings.push(`第 ${i + 1} 行金额无法解析，已跳过`)
      continue
    }
    records.push({
      line: i + 1,
      merchantNo,
      providerNo,
      amountCents,
      status: cleanValue(raw[statusCol]),
      tradeTime: cleanValue(raw[timeCol]),
      raw
    })
  }
  if (records.length === 0 && warnings.length === 0) {
    warnings.push('账单里没有可核对的记录')
  }
  return { kind, headers, records, ignoredLines, warnings }
}

export function mapWechatTransactionStatus(status: string): 'paid' | 'closed' | 'unknown' {
  const value = String(status || '').trim().toUpperCase()
  if (!value) return 'unknown'
  if (value.includes('REFUND') || value.includes('退款') || value.includes('SUCCESS') || value.includes('支付成功')) {
    return 'paid'
  }
  if (value.includes('CLOSED') || value.includes('REVOKED') || value.includes('关闭') || value.includes('撤销')) {
    return 'closed'
  }
  return 'unknown'
}

export function mapWechatRefundStatus(status: string): 'succeeded' | 'processing' | 'failed' | 'unknown' {
  const value = String(status || '').trim().toUpperCase()
  if (!value) return 'unknown'
  if (value.includes('SUCCESS') || value.includes('退款成功')) return 'succeeded'
  if (value.includes('PROCESSING') || value.includes('处理中')) return 'processing'
  if (value.includes('FAIL') || value.includes('CHANGE') || value.includes('ABNORMAL') || value.includes('失败') || value.includes('异常')) {
    return 'failed'
  }
  return 'unknown'
}
