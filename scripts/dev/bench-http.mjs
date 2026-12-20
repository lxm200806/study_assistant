#!/usr/bin/env node
/**
 * 轻量 HTTP 压测（无第三方依赖，keep-alive 连接池）。
 *
 * 用法：
 *   node scripts/dev/bench-http.mjs --url http://127.0.0.1:3005/api/auth/sessions \
 *     --token "$TOKEN" --duration 10 --concurrency 100
 *
 * 输出：总请求数、RPS、错误数、p50/p95/p99 延迟。
 */
import http from 'node:http'
import process from 'node:process'

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  if (index >= 0 && process.argv[index + 1] != null) return process.argv[index + 1]
  return fallback
}

const target = arg('url', 'http://127.0.0.1:3005/api/auth/sessions')
const token = arg('token', process.env.BENCH_TOKEN || '')
const durationMs = Math.max(1, Number(arg('duration', '10'))) * 1000
const concurrency = Math.max(1, Number(arg('concurrency', '100')))
const url = new URL(target)
const agent = new http.Agent({ keepAlive: true, maxSockets: concurrency })

const latencies = []
const statuses = new Map()
let errors = 0
const deadline = Date.now() + durationMs

function requestOnce() {
  return new Promise(resolve => {
    const started = process.hrtime.bigint()
    const req = http.request(
      url,
      {
        method: 'GET',
        agent,
        headers: token ? { authorization: `Bearer ${token}` } : {}
      },
      res => {
        res.resume()
        res.on('end', () => {
          latencies.push(Number(process.hrtime.bigint() - started) / 1e6)
          statuses.set(res.statusCode, (statuses.get(res.statusCode) || 0) + 1)
          if (res.statusCode >= 400) errors += 1
          resolve()
        })
      }
    )
    req.on('error', () => {
      errors += 1
      resolve()
    })
    req.end()
  })
}

async function worker() {
  while (Date.now() < deadline) {
    await requestOnce()
  }
}

const startedAt = Date.now()
await Promise.all(Array.from({ length: concurrency }, worker))
const elapsed = (Date.now() - startedAt) / 1000
latencies.sort((a, b) => a - b)

function percentile(ratio) {
  if (latencies.length === 0) return 0
  const index = Math.min(latencies.length - 1, Math.floor(latencies.length * ratio))
  return Number(latencies[index].toFixed(1))
}

console.log(
  JSON.stringify(
    {
      url: `${url.origin}${url.pathname}`,
      concurrency,
      durationSec: Number(elapsed.toFixed(2)),
      requests: latencies.length,
      rps: Number((latencies.length / elapsed).toFixed(1)),
      errors,
      statuses: Object.fromEntries(statuses),
      p50: percentile(0.5),
      p95: percentile(0.95),
      p99: percentile(0.99)
    },
    null,
    2
  )
)
