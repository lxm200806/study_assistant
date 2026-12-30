import request from 'supertest'
import { afterAll, describe, expect, it, vi } from 'vitest'

describe('createApp', () => {
  afterAll(() => vi.unstubAllEnvs())

  it(
    'returns a JSON 404 envelope for unknown routes',
    async () => {
      vi.stubEnv('JWT_SECRET', 'test_secret_at_least_32_characters_long')
      const { createApp } = await import('./app')

      const res = await request(createApp()).get('/api/definitely-not-a-route')

      expect(res.status).toBe(404)
      expect(res.body).toEqual({
        success: false,
        error: 'Not found',
        code: 'NOT_FOUND'
      })
    },
    60_000
  )

  it('acks ping without login or database', async () => {
    vi.stubEnv('JWT_SECRET', 'test_secret_at_least_32_characters_long')
    const { createApp } = await import('./app')
    const res = await request(createApp()).get('/api/ping')

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ success: true, data: { ack: true } })
  })

  it('exposes machine status without login or study counts', async () => {
    vi.stubEnv('JWT_SECRET', 'test_secret_at_least_32_characters_long')
    const { createApp } = await import('./app')
    const res = await request(createApp()).get('/api/ops/live')

    expect(res.status).toBe(200)
    expect(res.body.success).toBe(true)
    expect(res.body.data.activeLogins).toBeUndefined()
    expect(res.body.data.studying).toBeUndefined()
    expect(typeof res.body.data.starting).toBe('boolean')
  })

  it('requires a login before returning ops board counts', async () => {
    vi.stubEnv('JWT_SECRET', 'test_secret_at_least_32_characters_long')
    const { createApp } = await import('./app')
    const res = await request(createApp()).get('/api/admin/ops')

    expect(res.status).toBe(401)
    expect(res.body.code).toBe('UNAUTHORIZED')
  })
})
