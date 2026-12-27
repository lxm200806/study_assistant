/** 家长周报页的纯展示计算。 */

export function shiftWeek(weekStart: string, weeks: number): string {
  const [year, month, day] = weekStart.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day + weeks * 7))
  return date.toISOString().slice(0, 10)
}

const short = (key: string) => `${Number(key.slice(5, 7))}月${Number(key.slice(8, 10))}日`

export function weekTitle(weekStart: string, weekEnd: string, isCurrent: boolean): string {
  const range = `${short(weekStart)}～${short(weekEnd)}`
  return isCurrent ? `本周 · ${range}` : range
}

/** 和上一周比：多 3 / 少 2 / 持平。 */
export function weekDelta(current: number, previous: number, unit = ''): string {
  if (current > previous) return `比上周多 ${current - previous}${unit}`
  if (current < previous) return `比上周少 ${previous - current}${unit}`
  return '和上周一样'
}

export const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日']
