#!/usr/bin/env node
/**
 * WebSocket 空 ACK 探测。每个虚拟用户保持一条连接，每隔 2–5 秒发一条消息并等待 ACK。
 *
 *   node scripts/loadtest/ws-loadtest.mjs --url ws://tx.muxizhiyu.cn:1988/ws --stages 200,400,600
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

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

function openSocket(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url)
    const timer = setTimeout(() => {
      socket.close()
      reject(new Error('connect timeout'))
    }, 10_000)
    socket.addEventListener('open', () => {
      clearTimeout(timer)
      resolve(socket)
    })
    socket.addEventListener('error', () => {
      clearTimeout(timer)
      reject(new Error('connect failed'))
    })
  })
}

function requestAck(socket) {
  return new Promise(resolve => {
    const started = performance.now()
    const timer = setTimeout(() => {
      socket.removeEventListener('message', onMessage)
      resolve({ ok: false, ms: performance.now() - started })
    }, 10_000)
    function onMessage(event) {
      clearTimeout(timer)
      socket.removeEventListener('message', onMessage)
      let ok = false
      try {
        const body = JSON.parse(String(event.data))
        ok = body?.success === true && body?.data?.ack === true
      } catch {
        ok = false
      }
      resolve({ ok, ms: performance.now() - started })
    }
    socket.addEventListener('message', onMessage)
    socket.send('ping')
  })
}

async function runStage(url, users, seconds) {
  const samples = []
  let errors = 0
  let connectErrors = 0
  const deadline = Date.now() + seconds * 1000
  await Promise.all(Array.from({ length: users }, async () => {
    let socket
    try {
      socket = await openSocket(url)
    } catch {
      connectErrors++
      errors++
      return
    }
    await sleep(Math.random() * 5000)
    while (Date.now() < deadline) {
      const result = await requestAck(socket)
      samples.push(result.ms)
      if (!result.ok) errors++
      const wait = 2000 + Math.random() * 3000
      const remain = deadline - Date.now()
      if (remain <= 0) break
      await sleep(Math.min(wait, remain))
    }
    socket.close()
  }))
  samples.sort((a, b) => a - b)
  return {
    users,
    seconds,
    requests: samples.length,
    errors,
    connectErrors,
    rps: samples.length / seconds,
    p50: percentile(samples, 0.5),
    p95: percentile(samples, 0.95),
    p99: percentile(samples, 0.99),
    max: samples.length ? samples[samples.length - 1] : null
  }
}

async function main() {
  const url = String(arg('url', 'ws://tx.muxizhiyu.cn:1988/ws'))
  const stages = String(arg('stages', '200,400,600,1000,1500,2000')).split(',').map(Number).filter(n => n > 0)
  const stageSeconds = Math.max(10, Number(arg('stage-seconds', 30)))
  const reportPath = String(arg('report', 'logs/ws-loadtest.json'))
  const report = { startedAt: new Date().toISOString(), url, stageSeconds, stages: [] }

  const probe = await openSocket(url)
  const ack = await requestAck(probe)
  probe.close()
  if (!ack.ok) throw new Error('websocket ping 不可用')

  for (const users of stages) {
    console.log(`▶ ${users} 人，每人一条 WebSocket，每 2–5 秒一次，持续 ${stageSeconds}s`)
    const stage = await runStage(url, users, stageSeconds)
    report.stages.push(stage)
    console.log(
      `  请求 ${stage.requests}，${stage.rps.toFixed(1)}/s，错误 ${stage.errors}，连接失败 ${stage.connectErrors}，` +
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
