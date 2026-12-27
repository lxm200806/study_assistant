export function csvEscape(value: unknown): string {
  if (value == null) return ''
  const text = String(value)
  // 防止 Excel / WPS 把 =、+、-、@ 开头的内容当作公式执行
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  if (/[",\r\n]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`
  return safe
}

/** 生成带 UTF-8 BOM 的 CSV，Excel 直接打开中文不乱码。 */
export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvEscape).join(',')]
  for (const row of rows) lines.push(row.map(csvEscape).join(','))
  return `\uFEFF${lines.join('\r\n')}\r\n`
}

export function yuanText(cents: number): string {
  return (Number(cents || 0) / 100).toFixed(2)
}
