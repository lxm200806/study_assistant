#!/usr/bin/env node
/**
 * 把 ACK 服务压到 CPU 上限。固定并发、连接复用、请求之间不等待。
 *
 *   node scripts/loadtest/ack-saturate.mjs --host 127.0.0.1 --port 1988 --stages 1,8,32,64,128,256
 */
import http from 'node:http'
import { fork } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  if (index < 0 || index === process.argv.length - 1) return fallback
  return process.argv[index + 1]
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))]
}

function ping(host, port, agent) {
  return new Promise(resolve => {
    const started = performance.now()
    const req = http.get({ host, port, path: '/api/ping', agent }, res => {
      res.resume()
      res.on('end', () => resolve({
        ok: res.statusCode === 200,
        ms: performance.now() - started
      }))
    })
    req.on('error', () => resolve({ ok: false, ms: performance.now() - started }))
  })
}

async function runStage(host, port, concurrency, seconds) {
  const agent = new http.Agent({
    keepAlive: true,
    maxSockets: concurrency,
    maxFreeSockets: concurrency
  })
  const samples = []
  let errors = 0
  const deadline = Date.now() + seconds * 1000
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (Date.now() < deadline) {
      const result = await ping(host, port, agent)
      samples.push(result.ms)
      if (!result.ok) errors++
    }
  }))
  agent.destroy()
  samples.sort((a, b) => a - b)
  return {
    concurrency,
    seconds,
    samples,
    requests: samples.length,
    errors,
    rps: samples.length / seconds,
    p50: percentile(samples, 0.5),
    p95: percentile(samples, 0.95),
    p99: percentile(samples, 0.99),
    max: samples.length ? samples[samples.length - 1] : null
  }
}

function runWorker(host, port, concurrency, seconds) {
  return new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(import.meta.url), [
      '--worker',
      '--host', host,
      '--port', String(port),
      '--concurrency', String(concurrency),
      '--stage-seconds', String(seconds)
    ], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
    child.on('message', resolve)
    child.on('error', reject)
    child.on('exit', code => {
      if (code) reject(new Error(`worker exit ${code}`))
    })
  })
}

async function runStageAcrossWorkers(host, port, concurrency, seconds, workers) {
  const base = Math.floor(concurrency / workers)
  const extra = concurrency % workers
  const parts = await Promise.all(Array.from({ length: workers }, (_, index) => {
    const size = base + (index < extra ? 1 : 0)
    return size > 0 ? runWorker(host, port, size, seconds) : Promise.resolve({ samples: [], errors: 0 })
  }))
  const samples = parts.flatMap(part => part.samples).sort((a, b) => a - b)
  const errors = parts.reduce((sum, part) => sum + part.errors, 0)
  return {
    concurrency,
    workers,
    seconds,
    requests: samples.length,
    errors,
    rps: samples.length / seconds,
    p50: percentile(samples, 0.5),
    p95: percentile(samples, 0.95),
    p99: percentile(samples, 0.99),
    max: samples.length ? samples[samples.length - 1] : null
  }
}

async function main() {
  const host = String(arg('host', '127.0.0.1'))
  const port = Number(arg('port', 1988))
  if (process.argv.includes('--worker')) {
    const stage = await runStage(host, port, Number(arg('concurrency', 1)), Math.max(5, Number(arg('stage-seconds', 10))))
    process.send({ samples: stage.samples, errors: stage.errors })
    return
  }
  const stages = String(arg('stages', '1,8,32,64,128,256,512')).split(',').map(Number).filter(n => n > 0)
  const stageSeconds = Math.max(5, Number(arg('stage-seconds', 10)))
  const workers = Math.max(1, Number(arg('workers', 1)))
  const reportPath = String(arg('report', 'logs/ack-saturate.json'))
  const report = { startedAt: new Date().toISOString(), host, port, stageSeconds, workers, stages: [] }

  const probeAgent = new http.Agent({ keepAlive: true, maxSockets: 1 })
  const probe = await ping(host, port, probeAgent)
  probeAgent.destroy()
  if (!probe.ok) throw new Error('ping 不可用')

  for (const concurrency of stages) {
    console.log(`▶ 并发 ${concurrency}，进程 ${workers}，连接复用，持续 ${stageSeconds}s`)
    const stage = workers > 1
      ? await runStageAcrossWorkers(host, port, concurrency, stageSeconds, workers)
      : await runStage(host, port, concurrency, stageSeconds)
    report.stages.push(stage)
    console.log(
      `  请求 ${stage.requests}，${stage.rps.toFixed(0)}/s，错误 ${stage.errors}，` +
      `p50 ${stage.p50?.toFixed(1)} ms，p95 ${stage.p95?.toFixed(1)} ms，p99 ${stage.p99?.toFixed(1)} ms`
    )
  }

  await mkdir(dirname(reportPath), { recursive: true })
  await writeFile(reportPath, JSON.stringify(report, null, 2))
  console.log(`报告已写入 ${reportPath}`)
}

main().catch(error => {
  console.error(error.message || error)
  process.exit(1)
})
