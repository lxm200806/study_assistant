#!/usr/bin/env node
/**
 * APPX 图鉴静态资源服务。
 * 只读提供 assets/atlas 到 http://<host>:5174/static/atlas/*，
 * 供 APPX Web / 微信小程序 / App 加载词光缩略图与 word-to-id.json。
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const atlasRoot = path.join(repoRoot, 'assets', 'atlas')
const port = Number(process.env.APPX_ASSET_PORT || 5174)
const prefix = '/static/atlas/'

const MIME = {
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml'
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'public, max-age=3600',
    ...headers
  })
  res.end(body)
}

const server = http.createServer((req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url || '/', 'http://local').pathname)
    if (!pathname.startsWith(prefix)) {
      send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' })
      return
    }
    const relative = pathname.slice(prefix.length)
    const filePath = path.resolve(atlasRoot, relative)
    if (filePath !== atlasRoot && !filePath.startsWith(atlasRoot + path.sep)) {
      send(res, 403, 'Forbidden', { 'Content-Type': 'text/plain; charset=utf-8' })
      return
    }
    let stat
    try {
      stat = fs.statSync(filePath)
    } catch {
      send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' })
      return
    }
    if (!stat.isFile()) {
      send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' })
      return
    }
    const ext = path.extname(filePath).toLowerCase()
    res.writeHead(200, {
      'Access-Control-Allow-Origin': '*',
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'public, max-age=3600'
    })
    fs.createReadStream(filePath).pipe(res)
  } catch (error) {
    send(res, 500, String(error?.message || error), { 'Content-Type': 'text/plain; charset=utf-8' })
  }
})

server.on('error', error => {
  if (error && error.code === 'EADDRINUSE') {
    console.log(`[appx-assets] 端口 ${port} 已被占用，复用已有资源服务`)
    process.exit(0)
  }
  console.error('[appx-assets] 启动失败', error)
  process.exit(1)
})

server.listen(port, '0.0.0.0', () => {
  console.log(`[appx-assets] atlas server: http://127.0.0.1:${port}${prefix}`)
  console.log(`[appx-assets] 小程序请使用 http://192.168.31.245:${port}${prefix}`)
})
