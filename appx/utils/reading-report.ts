/** 「能读懂多少」页的纯展示计算。 */

export function readingLevelText(level: string): string {
  if (level === 'easy') return '可以轻松独立阅读'
  if (level === 'comfortable') return '可以独立阅读，偶尔查个词'
  if (level === 'supported') return '需要一些帮助'
  return '对现在偏难，先学生词再读'
}
