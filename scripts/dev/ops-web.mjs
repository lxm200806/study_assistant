#!/usr/bin/env node
/**
 * 本地开发用运维后台：静态托管 deploy/ops/index.html，并把 /api 代理到本地 API。
 * 端口默认 5082（OPS_WEB_PORT），API 默认 3005（API_PORT）。
 * 生产环境对应 prod-zhiyu-ops-web 容器（deploy/ops/Dockerfile）。
 */
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const PORT = Number(process.env.OPS_WEB_PORT || 5082)
const API_PORT = Number(process.env.API_PORT || 3005)
const INDEX_FILE = join(ROOT, 'deploy', 'ops', 'index.html')

function proxyApi(req, res) {
  const headers = { ...req.headers, host: `127.0.0.1:${API_PORT}` }
  const upstream = http.request(
    {
      hostname: '127.0.0.1',
      port: API_PORT,
      path: req.url,
      method: req.method,
      headers
    },
    upstreamRes => {
      res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers)
      upstreamRes.pipe(res)
    }
  )
  upstream.on('error', () => {
    if (res.headersSent) return
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ success: false, error: 'API 未启动' }))
  })
  req.pipe(upstream)
}

const server = http.createServer((req, res) => {
  const url = req.url || '/'
  if (url === '/api' || url.startsWith('/api/') || url.startsWith('/api?')) {
    proxyApi(req, res)
    return
  }
  if (url === '/' || url.startsWith('/?') || url === '/index.html') {
    const html = readFileSync(INDEX_FILE)
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache'
    })
    res.end(html)
    return
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
  res.end('Not found')
})

server.listen(PORT, '0.0.0.0', () => {
  console.log(`ops-web listening on http://0.0.0.0:${PORT} (/api -> 127.0.0.1:${API_PORT})`)
})
