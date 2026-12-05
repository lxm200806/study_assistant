export type QueryValue = string | number | boolean | null | undefined

/**
 * 微信小程序的 JS 运行时没有 URLSearchParams，API query 统一用这里拼接。
 * 空字符串 / null / undefined 会被跳过，其余值按 URL 规则编码。
 */
export function buildQuery(params: Record<string, QueryValue | QueryValue[]>): string {
  const parts: string[] = []
  for (const [key, raw] of Object.entries(params)) {
    const values = Array.isArray(raw) ? raw : [raw]
    for (const value of values) {
      if (value === null || value === undefined || value === '') continue
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    }
  }
  return parts.join('&')
}

export function withQuery(url: string, params: Record<string, QueryValue | QueryValue[]>): string {
  const query = buildQuery(params)
  return query ? `${url}?${query}` : url
}
