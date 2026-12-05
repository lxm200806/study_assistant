import { describe, expect, it } from 'vitest'
import { buildQuery, withQuery } from './query'

describe('buildQuery', () => {
  it('encodes keys and values', () => {
    expect(buildQuery({ bookCode: 'pep g3a', skill: 'reading', count: 10 })).toBe(
      'bookCode=pep%20g3a&skill=reading&count=10'
    )
  })

  it('skips empty values but keeps 0 and false', () => {
    expect(buildQuery({ a: '', b: null, c: undefined, d: 0, e: false })).toBe('d=0&e=false')
  })

  it('repeats array values', () => {
    expect(buildQuery({ ids: ['a', 'b'] })).toBe('ids=a&ids=b')
  })
})

describe('withQuery', () => {
  it('omits the question mark when there is no query', () => {
    expect(withQuery('/x', { a: '' })).toBe('/x')
    expect(withQuery('/x', { a: 1 })).toBe('/x?a=1')
  })
})
