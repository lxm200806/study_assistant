#!/usr/bin/env node
/**
 * 空 ACK 容量探测。每个虚拟用户每隔 2–5 秒请求一次 GET /api/ping，服务器只回确认。
 *
 *   node scripts/loadtest/ping-loadtest.mjs --api https://app.muxizhiyu.cn --stages 200,400,600,1000,1500,2000
 */
import http from 'node:http'
import https from 'node:https'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const agents = new Map()

function agentFor(target) {
  const key = target.origin
  let agent = agents.get(key)
  if (!agent) {
    const Agent = target.protocol === 'https:' ? https.Agent : http.Agent
    agent = new Agent({ keepAlive: true, maxSockets: 1024, maxFreeSockets: 256 })
    agents.set(key, agent)
  }
  return agent
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)))

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  if (index < 0 || index === process.argv.length - 1) return fallback
  return process.argv[index + 1]
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))]
}

function ping(api) {
  const target = new URL('/api/ping', api)
  const started = performance.now()
  return new Promise(resolve => {
    const client = target.protocol === 'https:' ? https : http
  const req = client.get({
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: target.pathname,
      agent: agentFor(target)
    }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => {
        const ms = performance.now() - started
        let body = null
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { body = null }
        const ok = res.statusCode === 200 && body?.success === true && body?.data?.ack === true
        resolve({ ok, ms, status: res.statusCode || 0 })
      })
    })
    req.setTimeout(10_000, () => req.destroy(new Error('timeout')))
    req.on('error', error => {
      resolve({
        ok: false,
        ms: performance.now() - started,
        status: 0,
        code: error?.message === 'timeout' ? 'timeout' : 'network'
      })
    })
  })
}

async function runStage(api, users, seconds) {
  const samples = []
  let errors = 0
  const deadline = Date.now() + seconds * 1000
  await Promise.all(Array.from({ length: users }, async () => {
    await sleep(Math.random() * 5000)
    while (Date.now() < deadline) {
      const result = await ping(api)
      samples.push(result.ms)
      if (!result.ok) errors++
      const wait = 2000 + Math.random() * 3000
      const remain = deadline - Date.now()
      if (remain <= 0) break
      await sleep(Math.min(wait, remain))
    }
  }))
  samples.sort((a, b) => a - b)
  return {
    users,
    seconds,
    requests: samples.length,
    errors,
    errorRate: samples.length ? errors / samples.length : 0,
    rps: samples.length / seconds,
    p50: percentile(samples, 0.5),
    p95: percentile(samples, 0.95),
    p99: percentile(samples, 0.99),
    max: samples.length ? samples[samples.length - 1] : null
  }
}

async function main() {
  const api = String(arg('api', 'https://app.muxizhiyu.cn')).replace(/\/$/, '')
  const stages = String(arg('stages', '200,400,600,1000,1500,2000')).split(',').map(Number).filter(n => n > 0)
  const stageSeconds = Math.max(10, Number(arg('stage-seconds', 30)))
  const reportPath = String(arg('report', 'logs/ping-loadtest.json'))
  const report = { startedAt: new Date().toISOString(), api, stageSeconds, stages: [] }

  const probe = await ping(api)
  if (!probe.ok) throw new Error(`ping 不可用：HTTP ${probe.status}`)

  for (const users of stages) {
    console.log(`▶ ${users} 人，每人每 2–5 秒一次 ping，持续 ${stageSeconds}s`)
    const stage = await runStage(api, users, stageSeconds)
    report.stages.push(stage)
    console.log(
      `  请求 ${stage.requests}，${stage.rps.toFixed(1)}/s，错误 ${stage.errors}，` +
      `p50 ${stage.p50?.toFixed(0)} ms，p95 ${stage.p95?.toFixed(0)} ms，p99 ${stage.p99?.toFixed(0)} ms，max ${stage.max?.toFixed(0)} ms`
    )
    await sleep(3000)
  }

  await mkdir(dirname(reportPath), { recursive: true })
  await writeFile(reportPath, JSON.stringify(report, null, 2))
  console.log(`报告已写入 ${reportPath}`)
}

main().catch(error => {
  console.error(error.message || error)
  process.exit(1)
})
