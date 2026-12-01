/** 人教版 PEP/精通课本的版本年份；用于在词书列表和文章课本列表里区分老版/新版。 */
const YEARS: Record<string, number> = {
  'pep-g3a-2024': 2024,
  'pep-g3b-2025': 2025,
  'pep-g4a-2025': 2025,
  'pep-g4b-2026': 2026,
  'pep-g5a-2026': 2024,
  'pep-g4b-legacy': 2013,
  'pep-g5a-legacy': 2013,
  'pep-g5b-legacy': 2013,
  'pep-g6a-legacy': 2013,
  'pep-g6b-legacy': 2013,
  'jt-g3a-2024': 2024,
  'jt-g3b-2025': 2025,
  'jt-g4a-2025': 2025,
  'jt-g4b': 2013,
  'jt-g5a': 2013,
  'jt-g5b': 2013,
  'jt-g6a': 2013,
  'jt-g6b': 2013
}

export interface BookEdition {
  edition: 'new' | 'old'
  year: number
  label: string
}

export function getBookEdition(code: string | null | undefined): BookEdition | null {
  if (!code) return null
  const explicit = YEARS[code]
  if (explicit) {
    return {
      edition: explicit >= 2024 ? 'new' : 'old',
      year: explicit,
      label: `${explicit >= 2024 ? '新版' : '老版'} ${explicit}`
    }
  }
  const match = code.match(/-(\d{4})$/)
  if (match) {
    const year = Number(match[1])
    return { edition: 'new', year, label: `新版 ${year}` }
  }
  if (code.includes('-legacy')) {
    return { edition: 'old', year: 2013, label: '老版 2013' }
  }
  return null
}
