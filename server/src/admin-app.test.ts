import request from 'supertest'
import { afterAll, describe, expect, it, vi } from 'vitest'

describe('createAdminApp', () => {
  afterAll(() => vi.unstubAllEnvs())

  it('does not serve student routes', async () => {
    vi.stubEnv('JWT_SECRET', 'test_secret_at_least_32_characters_long')
    const { createAdminApp } = await import('./admin-app')

    const res = await request(createAdminApp()).get('/api/books')

    expect(res.status).toBe(404)
    expect(res.body.code).toBe('NOT_FOUND')
  }, 30_000)

  it('requires a login before returning the ops board', async () => {
    vi.stubEnv('JWT_SECRET', 'test_secret_at_least_32_characters_long')
    const { createAdminApp } = await import('./admin-app')

    const res = await request(createAdminApp()).get('/api/admin/ops')

    expect(res.status).toBe(401)
    expect(res.body.code).toBe('UNAUTHORIZED')
  }, 30_000)
})
