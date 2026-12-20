#!/usr/bin/env node
/**
 * 一键打包音频：assets/audio → assets/audio-<时间戳>.tar
 *
 * 压缩包内是 assets/audio 的「内容」（顶层为 us-female/...），不带外层 audio/ 目录，
 * 在 NAS 上直接解压到原目录即可覆盖：tar -xf audio-<时间戳>.tar -C <NAS>/static/audio
 *
 * 用法：
 *   node assets/compress-audio.mjs
 *   node assets/compress-audio.mjs --out assets/audio-upload.tar
 *   node assets/compress-audio.mjs --gzip          # 额外 gzip；MP3 已压缩，收益很小
 *   node assets/compress-audio.mjs --force         # --out 已存在时覆盖
 *
 * MP3 本身已是压缩格式，默认只做 tar 打包（速度最快、体积几乎不变）。
 * Windows 使用系统自带的 C:\Windows\System32\tar.exe，避免 Git Bash 的
 * GNU tar 把 "D:\..." 当成远程主机。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ASSETS_DIR = path.dirname(fileURLToPath(import.meta.url))
const SOURCE_NAME = 'audio'
const SOURCE_DIR = path.join(ASSETS_DIR, SOURCE_NAME)
const DEFAULT_GZIP = false

function usage() {
  return `
一键打包音频（${SOURCE_DIR}）

用法：
  node assets/compress-audio.mjs [options]

选项：
  --out <file>   输出文件；默认 assets/${SOURCE_NAME}-<时间戳>.tar
  --gzip         额外 gzip；MP3 已压缩，通常只增加耗时
  --no-gzip      只打包为 .tar（默认）
  --force        --out 已存在时允许覆盖
  --help         显示帮助
`.trim()
}

function parseArgs(argv) {
  const options = { gzip: DEFAULT_GZIP, outPath: null, force: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      console.log(usage())
      process.exit(0)
    }
    if (arg === '--gzip') {
      options.gzip = true
    } else if (arg === '--no-gzip') {
      options.gzip = false
    } else if (arg === '--force') {
      options.force = true
    } else if (arg === '--out') {
      const value = argv[i + 1]
      if (!value || value.startsWith('--')) throw new Error('缺少 --out 的值')
      options.outPath = path.resolve(value)
      i += 1
    } else {
      throw new Error(`未知参数：${arg}`)
    }
  }
  return options
}

function tarCommand() {
  if (process.platform !== 'win32') return 'tar'
  const systemTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
  return fs.existsSync(systemTar) ? systemTar : 'tar'
}

function walk(dir) {
  let files = 0
  let bytes = 0
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      const nested = walk(fullPath)
      files += nested.files
      bytes += nested.bytes
    } else if (entry.isFile()) {
      files += 1
      bytes += fs.statSync(fullPath).size
    }
  }
  return { files, bytes }
}

function formatBytes(bytes) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`
}

function timestamp() {
  const now = new Date()
  const pad = value => String(value).padStart(2, '0')
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  )
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  if (!fs.existsSync(SOURCE_DIR)) {
    throw new Error(`源目录不存在：${SOURCE_DIR}`)
  }

  const stats = walk(SOURCE_DIR)
  if (!stats.files) throw new Error(`源目录为空：${SOURCE_DIR}`)

  const ext = options.gzip ? '.tar.gz' : '.tar'
  const outPath =
    options.outPath || path.join(ASSETS_DIR, `${SOURCE_NAME}-${timestamp()}${ext}`)
  const relativeToSource = path.relative(SOURCE_DIR, outPath)
  if (relativeToSource && !relativeToSource.startsWith('..') && !path.isAbsolute(relativeToSource)) {
    throw new Error('输出文件不能放在源目录内')
  }
  if (fs.existsSync(outPath) && !options.force) {
    throw new Error(`输出已存在：${outPath}（加 --force 覆盖，或用 --out 换名字）`)
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true })

  const entries = fs.readdirSync(SOURCE_DIR).sort()
  const args = options.gzip
    ? ['-czf', outPath, ...entries]
    : ['-cf', outPath, ...entries]

  console.log(`源：${SOURCE_DIR}`)
  console.log(`文件：${stats.files} 个，${formatBytes(stats.bytes)}`)
  console.log(
    `输出：${outPath}${options.gzip ? '（gzip）' : '（仅打包，MP3 通常无需再压缩）'}`
  )
  console.log('解压：直接解压到 static/audio/（包内顶层为 us-female/...，无外层 audio 目录）')

  const started = Date.now()
  const result = spawnSync(tarCommand(), args, {
    cwd: SOURCE_DIR,
    stdio: ['ignore', 'inherit', 'inherit']
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`tar 退出码 ${result.status}`)

  const outBytes = fs.statSync(outPath).size
  console.log(
    `完成：${formatBytes(outBytes)}，用时 ${((Date.now() - started) / 1000).toFixed(1)} 秒`
  )
}

try {
  main()
} catch (error) {
  console.error(`[compress-audio] ${error.message}`)
  process.exitCode = 1
}
