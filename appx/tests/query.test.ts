import { describe, expect, it } from 'vitest'
import { buildQuery, withQuery } from '@/utils/query'

describe('appx query builder', () => {
  it('encodes keys and values', () => {
    expect(buildQuery({ q: 'hello world', page: 2 })).toBe('q=hello%20world&page=2')
  })

  it('skips empty values but keeps 0 and false', () => {
    expect(buildQuery({ a: '', b: null, c: undefined, zero: 0, flag: false })).toBe('zero=0&flag=false')
  })

  it('repeats array values and omits ? when empty', () => {
    expect(buildQuery({ tag: ['a', 'b'] })).toBe('tag=a&tag=b')
    expect(withQuery('/api/books', {})).toBe('/api/books')
  })
})
