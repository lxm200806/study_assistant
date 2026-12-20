import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { UNITS_DIR, loadCurriculumUnits, unitsPath } from './curriculum-units'

describe('runtime curriculum units', () => {
  it('reads book units from runtime data (shipped in Docker image)', () => {
    expect(UNITS_DIR.endsWith(path.join('runtime', 'english', 'units'))).toBe(true)
    expect(unitsPath('pep-g3a-2024')).toBe(path.join(UNITS_DIR, 'pep-g3a-2024.json'))

    const units = loadCurriculumUnits('pep-g3a-2024')
    expect(units.length).toBeGreaterThan(0)
    expect(units[0].id).toBeTruthy()
    expect(units[0].words.length).toBeGreaterThan(0)
  })

  it('prepends zhiyu-a1 test units', () => {
    const units = loadCurriculumUnits('zhiyu-a1')
    expect(units.some(unit => unit.id === 'ut1')).toBe(true)
  })

  it('returns an empty list for unknown books', () => {
    expect(loadCurriculumUnits('no-such-book')).toEqual([])
  })
})
