#!/usr/bin/env node
/**
 * APPX 静态资源服务（本地开发）。
 * 只读提供（与线上 COS <assetBase> 下的相对路径一致）：
 *   /atlas/*                   ← assets/atlas（兼容 /static/atlas/*）
 *   /audio/<目录>/*            ← assets/audio/<目录> 或 assets/<目录>（兼容 /static/audio/...）
 * 供 APPX Web / 微信小程序 / App 加载图鉴与音频。
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const port = Number(process.env.APPX_ASSET_PORT || 5174)

const ROOTS = [
  { prefix: '/atlas/', root: path.join(repoRoot, 'assets', 'atlas') },
  { prefix: '/static/atlas/', root: path.join(repoRoot, 'assets', 'atlas') }
]

const MIME = {
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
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

function resolveStatic(pathname) {
  for (const entry of ROOTS) {
    if (!pathname.startsWith(entry.prefix)) continue
    const relative = pathname.slice(entry.prefix.length)
    const filePath = path.resolve(entry.root, relative)
    if (filePath !== entry.root && !filePath.startsWith(entry.root + path.sep)) {
      return { forbidden: true }
    }
    return { root: entry.root, filePath }
  }
  // 音频目录映射：/audio/<目录>/...（兼容旧 /static/audio/<目录>/...）
  //   优先 assets/audio/<目录>/...（如 us-female），其次 assets/<目录>/...（如 audio_v2/us-female）
  const audioPrefix = pathname.startsWith('/audio/')
    ? '/audio/'
    : pathname.startsWith('/static/audio/')
      ? '/static/audio/'
      : ''
  if (audioPrefix.length > 0) {
    const rest = pathname.slice(audioPrefix.length)
    const slash = rest.indexOf('/')
    if (slash <= 0) return null
    const roots = [
      path.join(repoRoot, 'assets', 'audio'),
      path.join(repoRoot, 'assets')
    ]
    for (const root of roots) {
      const filePath = path.resolve(root, rest)
      if (filePath !== root && !filePath.startsWith(root + path.sep)) {
        return { forbidden: true }
      }
      try {
        if (fs.statSync(filePath).isFile()) return { root, filePath }
      } catch {
        // 尝试下一个候选根目录
      }
    }
    return { root: roots[0], filePath: path.resolve(roots[0], rest) }
  }
  return null
}

const server = http.createServer((req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url || '/', 'http://local').pathname)
    const target = resolveStatic(pathname)
    if (target == null) {
      send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' })
      return
    }
    if (target.forbidden) {
      send(res, 403, 'Forbidden', { 'Content-Type': 'text/plain; charset=utf-8' })
      return
    }
    let stat
    try {
      stat = fs.statSync(target.filePath)
    } catch {
      send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' })
      return
    }
    if (!stat.isFile()) {
      send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' })
      return
    }
    const ext = path.extname(target.filePath).toLowerCase()
    res.writeHead(200, {
      'Access-Control-Allow-Origin': '*',
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'public, max-age=3600'
    })
    fs.createReadStream(target.filePath).pipe(res)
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
  console.log(`[appx-assets] asset server: http://127.0.0.1:${port}/static/`)
  console.log(`[appx-assets] 小程序请使用 http://192.168.31.245:${port}/static/`)
})
