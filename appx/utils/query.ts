export type QueryValue = string | number | boolean | null | undefined
export type QueryParams = Record<string, QueryValue | QueryValue[]>

/** 跨端查询串拼接；不用 URLSearchParams（微信小程序运行时没有该全局）。 */
export function buildQuery(params: QueryParams): string {
  const parts: string[] = []
  const keys = Object.keys(params)
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]
    const raw = params[key]
    const values = Array.isArray(raw) ? raw : [raw]
    for (let j = 0; j < values.length; j++) {
      const value = values[j]
      if (value === null || value === undefined || value === '') continue
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    }
  }
  return parts.join('&')
}

export function withQuery(url: string, params: QueryParams): string {
  const query = buildQuery(params)
  return query.length > 0 ? `${url}?${query}` : url
}
