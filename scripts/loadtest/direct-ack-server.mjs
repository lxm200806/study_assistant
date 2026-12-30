#!/usr/bin/env node
/**
 * 独立容量探测进程：HTTP ping 和 WebSocket 都只回 ACK，不连数据库。
 * 只给测试容器使用，不进入业务 API。
 */
import http from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(path.join(process.cwd(), 'package.json'))
const { WebSocketServer } = require('ws')

const port = Number(process.env.PORT || 1988)
const ack = JSON.stringify({ success: true, data: { ack: true } })
// 空闲超过客户端 2–5 秒间隔时不要先断开，便于复用同一条连接。
const keepAliveMs = 60_000

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/api/ping' || req.url === '/ping')) {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(ack)
    return
  }
  res.writeHead(404, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ success: false, error: 'Not found' }))
})

const sockets = new WebSocketServer({ server, path: '/ws' })
sockets.on('connection', socket => {
  socket.on('message', () => {
    if (socket.readyState === socket.OPEN) socket.send(ack)
  })
})

server.keepAliveTimeout = keepAliveMs
server.headersTimeout = keepAliveMs + 5_000
server.listen(port, '0.0.0.0', () => {
  console.log(`direct ack listening on ${port}`)
})
