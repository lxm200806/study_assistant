#!/usr/bin/env node
/**
 * 跨平台开发进程管理器（Windows Git Bash / PowerShell / Linux / macOS）。
 *
 * 取代 stop-port.sh 的 lsof、restart-*.sh 的 python3 以及 npm/bash wrapper PID：
 * 记录真实子进程 PID，停止时按进程树 / 进程组回收，端口查找做跨平台回退。
 *
 * 用法:
 *   node scripts/dev/dev.mjs start  [all|api|appx|admin|ops] [--foreground] [--no-db] [--no-migrate] [--no-generate]
 *   node scripts/dev/dev.mjs stop   [all|api|appx|admin|ops]
 *   node scripts/dev/dev.mjs restart[all|api|appx|admin|ops] [...start flags]
 *   node scripts/dev/dev.mjs status [all|api|appx|admin|ops]
 *   node scripts/dev/dev.mjs migrate
 *   node scripts/dev/dev.mjs kill-port <port> [label]
 *
 * `all` = API + APPX Web + Admin Web + Ops Web；旧版 H5 已放弃，不再支持启动或状态检查。
 */

import { spawn, spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const SERVER_DIR = join(ROOT, 'server')
const LOGS_DIR = join(ROOT, 'logs')
const IS_WIN = process.platform === 'win32'

function readEnvPort() {
  if (process.env.API_PORT && /^\d+$/.test(process.env.API_PORT.trim())) {
    return Number(process.env.API_PORT.trim())
  }
  const envFile = join(SERVER_DIR, '.env')
  if (existsSync(envFile)) {
    for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*PORT\s*=\s*(.+?)\s*$/)
      if (!match) continue
      const value = match[1].replace(/^["']|["']$/g, '').trim()
      if (/^\d+$/.test(value)) return Number(value)
    }
  }
  return 3005
}

const API_PORT = readEnvPort()
const APPX_WEB_PORT = Number(process.env.APPX_WEB_PORT || 8088)
const APPX_ASSET_PORT = Number(process.env.APPX_ASSET_PORT || 5174)
const ADMIN_WEB_PORT = Number(process.env.ADMIN_WEB_PORT || 5081)
const OPS_WEB_PORT = Number(process.env.OPS_WEB_PORT || 5082)

const TARGETS = {
  api: {
    key: 'api',
    name: '后端 API',
    port: API_PORT,
    cwd: SERVER_DIR,
    pidFile: join(LOGS_DIR, 'server.pid'),
    logFile: join(LOGS_DIR, 'server.log'),
    readyUrl: `http://127.0.0.1:${API_PORT}/api/books`
  },
  appx: {
    key: 'appx',
    name: 'APPX Web',
    port: APPX_WEB_PORT,
    extraPorts: [APPX_ASSET_PORT],
    cwd: ROOT,
    pidFile: join(LOGS_DIR, 'appx.pid'),
    logFile: join(LOGS_DIR, 'appx.log'),
    readyUrl: `http://127.0.0.1:${APPX_WEB_PORT}/`
  },
  admin: {
    key: 'admin',
    name: '管理后台',
    port: ADMIN_WEB_PORT,
    cwd: ROOT,
    pidFile: join(LOGS_DIR, 'admin.pid'),
    logFile: join(LOGS_DIR, 'admin.log'),
    readyUrl: `http://127.0.0.1:${ADMIN_WEB_PORT}/`
  },
  ops: {
    key: 'ops',
    name: '运维后台',
    port: OPS_WEB_PORT,
    cwd: ROOT,
    pidFile: join(LOGS_DIR, 'ops.pid'),
    logFile: join(LOGS_DIR, 'ops.log'),
    readyUrl: `http://127.0.0.1:${OPS_WEB_PORT}/`
  }
}

function isWindows() {
  return IS_WIN
}

function ensureLogsDir() {
  if (!existsSync(LOGS_DIR)) mkdirSync(LOGS_DIR, { recursive: true })
}

function readPid(file) {
  try {
    const pid = Number.parseInt(readFileSync(file, 'utf8').trim(), 10)
    return Number.isInteger(pid) && pid > 0 ? pid : null
  } catch {
    return null
  }
}

function processAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error && error.code === 'EPERM'
  }
}

function commandExists(command) {
  const probe = isWindows() ? 'where' : 'which'
  const result = spawnSync(probe, [command], { stdio: 'ignore' })
  return !result.error && result.status === 0
}

let bashPathCache

// Windows 的 PATH 里 bash 通常是 WSL 的 C:\Windows\System32\bash.exe，
// 在 PowerShell 下必须优先使用 Git Bash，否则脚本会落到 WSL 里读不到仓库。
function resolveBash() {
  if (bashPathCache !== undefined) return bashPathCache
  if (isWindows()) {
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files'
    const candidates = [
      join(programFiles, 'Git', 'bin', 'bash.exe'),
      join(programFiles, 'Git', 'usr', 'bin', 'bash.exe'),
      process.env.LOCALAPPDATA
        ? join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe')
        : null
    ]
    for (const candidate of candidates) {
      if (candidate && existsSync(candidate)) {
        bashPathCache = candidate
        return bashPathCache
      }
    }
  }
  bashPathCache = commandExists('bash') ? 'bash' : null
  return bashPathCache
}

function databaseTarget() {
  const fallback = { host: '127.0.0.1', port: 5432 }
  const envFile = join(SERVER_DIR, '.env')
  if (!existsSync(envFile)) return fallback
  const line = readFileSync(envFile, 'utf8')
    .split(/\r?\n/)
    .find(item => /^\s*DATABASE_URL\s*=/.test(item))
  if (!line) return fallback
  const raw = line
    .slice(line.indexOf('=') + 1)
    .trim()
    .replace(/^["']|["']$/g, '')
  try {
    const parsed = new URL(raw)
    return {
      host: parsed.hostname || fallback.host,
      port: parsed.port ? Number(parsed.port) : 5432
    }
  } catch {
    return fallback
  }
}

function listListeningPidsWin(port) {
  const result = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8' })
  if (result.error || !result.stdout) return []
  const pids = new Set()
  for (const raw of result.stdout.split(/\r?\n/)) {
    const columns = raw.trim().split(/\s+/)
    if (columns.length < 5 || columns[0] !== 'TCP' || columns[3] !== 'LISTENING') continue
    if (!columns[1].endsWith(`:${port}`)) continue
    const pid = Number.parseInt(columns[4], 10)
    if (Number.isInteger(pid) && pid > 0) pids.add(pid)
  }
  return [...pids]
}

function listListeningPidsPosix(port) {
  const pids = new Set()

  if (commandExists('ss')) {
    const result = spawnSync('ss', ['-ltnp'], { encoding: 'utf8' })
    if (!result.error && result.stdout) {
      for (const line of result.stdout.split(/\r?\n/)) {
        if (!line.includes(`:${port} `) && !line.includes(`:${port}\t`)) continue
        for (const match of line.matchAll(/pid=(\d+)/g)) {
          pids.add(Number.parseInt(match[1], 10))
        }
      }
    }
  }

  if (pids.size === 0 && commandExists('lsof')) {
    const result = spawnSync('lsof', ['-t', `-i:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' })
    if (!result.error && result.stdout) {
      for (const line of result.stdout.split(/\r?\n/)) {
        const pid = Number.parseInt(line.trim(), 10)
        if (Number.isInteger(pid) && pid > 0) pids.add(pid)
      }
    }
  }

  return [...pids]
}

function listListeningPids(port) {
  return isWindows() ? listListeningPidsWin(port) : listListeningPidsPosix(port)
}

function isPortOpen(port, host = '127.0.0.1') {
  return new Promise(resolvePort => {
    const socket = net.connect({ host, port })
    const finish = open => {
      socket.destroy()
      resolvePort(open)
    }
    socket.setTimeout(500)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

function killTree(pid) {
  if (!pid || pid === process.pid) return
  if (isWindows()) {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
    return
  }
  for (const signal of ['SIGTERM']) {
    try {
      process.kill(-pid, signal)
      return
    } catch {
      // not a process-group leader; fall back to the pid itself
    }
    try {
      process.kill(pid, signal)
      return
    } catch {
      // already gone
    }
  }
}

function forceKill(pid) {
  if (!pid || pid === process.pid) return
  if (isWindows()) {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
    return
  }
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // already gone
    }
  }
}

const sleep = ms => new Promise(done => setTimeout(done, ms))

async function waitForReady(url, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await httpOk(url)) return true
    await sleep(500)
  }
  return false
}

function httpOk(url) {
  return new Promise(resolveOk => {
    const request = http.get(url, response => {
      response.resume()
      resolveOk(response.statusCode >= 200 && response.statusCode < 400)
    })
    request.setTimeout(2000, () => {
      request.destroy()
      resolveOk(false)
    })
    request.on('error', () => resolveOk(false))
  })
}

const VIRTUAL_ADAPTER = /(vEthernet|WSL|VirtualBox|VMware|Hyper-V|Loopback|Tailscale|ZeroTier|docker)/i

function lanAddresses() {
  const addresses = []
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const item of list || []) {
      if (item.family !== 'IPv4' || item.internal) continue
      addresses.push({ address: item.address, name, virtual: VIRTUAL_ADAPTER.test(name) })
    }
  }
  // 真实 Wi-Fi/以太网优先，避免把 Hyper-V/WSL 的 172.x 当成手机可访问地址
  return addresses.sort((a, b) => Number(a.virtual) - Number(b.virtual))
}

function targetPorts(target) {
  return [target.port, ...(target.extraPorts || [])]
}

function targetListeners(target) {
  return [...new Set(targetPorts(target).flatMap(port => listListeningPids(port)))]
}

async function anyPortOpen(ports) {
  for (const port of ports) {
    if (await isPortOpen(port)) return true
  }
  return false
}

async function waitForPortsFreeStable(ports, timeoutMs = 4000, stableMs = 1200) {
  const deadline = Date.now() + timeoutMs
  let freeSince = null
  while (Date.now() < deadline) {
    if (await anyPortOpen(ports)) {
      freeSince = null
    } else if (freeSince === null) {
      freeSince = Date.now()
    } else if (Date.now() - freeSince >= stableMs) {
      return true
    }
    await sleep(150)
  }
  return !(await anyPortOpen(ports))
}

function printUrls(target) {
  console.log('────────────────────────────────────')
  console.log(`  ${target.name}`)
  console.log('────────────────────────────────────')
  console.log(`  本机: http://localhost:${target.port}`)
  for (const { address, name, virtual } of lanAddresses()) {
    console.log(`  局域网: http://${address}:${target.port}${virtual ? `  (${name}，虚拟网卡)` : ''}`)
  }
  if (target.key === 'appx') {
    console.log(`  API 代理: /api -> http://127.0.0.1:${API_PORT}`)
    console.log(`  资源服务: http://127.0.0.1:${APPX_ASSET_PORT}/static/atlas/`)
  }
  if (target.key === 'admin' || target.key === 'ops') {
    console.log(`  API 代理: /api -> http://127.0.0.1:${API_PORT}`)
  }
  console.log('────────────────────────────────────')
}

function buildCommand(target) {
  if (target.key === 'api') {
    return {
      command: process.execPath,
      args: [join(SERVER_DIR, 'node_modules', 'nodemon', 'bin', 'nodemon.js')],
      env: process.env
    }
  }
  if (target.key === 'admin') {
    return {
      command: process.execPath,
      args: [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), '--config', 'admin/vite.config.ts'],
      env: { ...process.env, ADMIN_WEB_PORT: String(target.port) }
    }
  }
  if (target.key === 'ops') {
    return {
      command: process.execPath,
      args: [join(ROOT, 'scripts', 'dev', 'ops-web.mjs')],
      env: { ...process.env, OPS_WEB_PORT: String(target.port), API_PORT: String(API_PORT) }
    }
  }
  return {
    command: process.execPath,
    args: [join(ROOT, 'scripts', 'dev', 'appx-hx.mjs'), 'launch', 'web', '--project', 'appx'],
    env: process.env
  }
}

function runNodeScript(scriptPath, args, cwd) {
  if (!existsSync(scriptPath)) {
    console.warn(`⚠️  未找到 ${scriptPath}，已跳过`)
    return true
  }
  const result = spawnSync(process.execPath, [scriptPath, ...args], { cwd, stdio: 'inherit' })
  return !result.error && result.status === 0
}

function prismaScript() {
  return join(SERVER_DIR, 'node_modules', 'prisma', 'build', 'index.js')
}

async function ensureDatabase() {
  const db = databaseTarget()
  if (await isPortOpen(db.port, db.host)) {
    console.log(`🐘 数据库已就绪 (${db.host}:${db.port})`)
    return true
  }
  const script = join(ROOT, 'scripts', 'db', 'start-db.sh')
  if (!existsSync(script)) return true
  const bash = resolveBash()
  if (!bash) {
    console.warn('⚠️  未找到 bash，跳过数据库自动启动；请确认 PostgreSQL 已运行')
    return false
  }
  console.log('🐘 检查数据库…')
  // Git Bash 会吞掉 Windows 反斜杠路径，这里统一用仓库内相对路径
  const result = spawnSync(bash, ['scripts/db/start-db.sh'], { cwd: ROOT, stdio: 'inherit' })
  if (!result.error && result.status === 0) return true
  if (await isPortOpen(db.port, db.host)) {
    console.warn('⚠️  start-db.sh 返回非 0，但数据库端口已就绪，继续启动')
    return true
  }
  return false
}

function runMigrations() {
  const script = prismaScript()
  console.log('🗄️  prisma migrate deploy…')
  return runNodeScript(script, ['migrate', 'deploy'], SERVER_DIR)
}

function runPrismaGenerate() {
  console.log('⚙️  prisma generate…')
  return runNodeScript(prismaScript(), ['generate'], SERVER_DIR)
}

async function openLogFile(logFile) {
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      return { fd: openSync(logFile, 'a'), file: logFile }
    } catch (error) {
      if (!['EBUSY', 'EPERM', 'EACCES'].includes(error && error.code)) throw error
      await sleep(200)
    }
  }
  const fallback = logFile.replace(/\.log$/, `-${Date.now()}.log`)
  console.warn(`⚠️  ${logFile} 被其他进程占用，改写到 ${fallback}`)
  return { fd: openSync(fallback, 'a'), file: fallback }
}

async function stopTarget(target) {
  const ports = targetPorts(target)
  const listeners = targetListeners(target)
  const launcher = readPid(target.pidFile)
  const portBusy = listeners.length > 0 || (await anyPortOpen(ports))
  const portLabel = ports.join('/')

  if (!portBusy) {
    console.log(`✓ ${target.name}（端口 ${portLabel}）未在运行`)
    rmSync(target.pidFile, { force: true })
    return true
  }

  // 先杀端口监听者，再回收 pid 文件记录的启动器（nodemon/HBuilderX 包装进程）。
  // 只杀监听者时，nodemon 会在几秒后重新拉起子进程，把端口和日志文件继续占住。
  if (listeners.length > 0) {
    console.log(`→ 停止 ${target.name}（监听 PID ${listeners.join(', ')}）…`)
    for (const pid of listeners) killTree(pid)
  }

  if (launcher && processAlive(launcher) && !listeners.includes(launcher)) {
    console.log(`→ 回收 ${target.name} 启动器（PID ${launcher}）…`)
    killTree(launcher)
  }

  if (await waitForPortsFreeStable(ports)) {
    rmSync(target.pidFile, { force: true })
    console.log(`✓ ${target.name} 已停止，端口 ${portLabel} 已释放`)
    return true
  }

  // 兜底：端口被重新绑定（watchdog 重启）或无法读取监听 PID 时强制清理
  for (const pid of targetListeners(target)) forceKill(pid)

  if (await waitForPortsFreeStable(ports, 4000, 800)) {
    rmSync(target.pidFile, { force: true })
    console.log(`✓ ${target.name} 已强制停止，端口 ${portLabel} 已释放`)
    return true
  }

  console.error(`✗ ${target.name} 端口 ${portLabel} 仍被占用：${targetListeners(target).join(', ')}`)
  return false
}

async function startTarget(target, options) {
  if (await anyPortOpen(targetPorts(target))) {
    console.log(`端口 ${targetPorts(target).join('/')} 已被占用，先停止旧进程`)
    if (!(await stopTarget(target))) return false
  }

  if (target.key === 'api') {
    if (!options.noDb && !(await ensureDatabase())) {
      console.warn('⚠️  数据库检查未通过，继续尝试启动（API 可能启动失败）')
    }
    if (!options.noGenerate && !runPrismaGenerate()) {
      console.error('✗ prisma generate 失败')
      return false
    }
    if (!options.noMigrate && !runMigrations()) {
      console.error('✗ prisma migrate deploy 失败')
      return false
    }
  }

  ensureLogsDir()
  printUrls(target)

  const { command, args, env } = buildCommand(target)
  let child
  let activeLogFile = target.logFile

  if (options.foreground) {
    child = spawn(command, args, { cwd: target.cwd, stdio: 'inherit', env })
  } else {
    const { fd: logFd, file } = await openLogFile(target.logFile)
    activeLogFile = file
    child = spawn(command, args, {
      cwd: target.cwd,
      detached: true,
      stdio: ['ignore', logFd, logFd],
      env,
      windowsHide: true
    })
    closeSync(logFd)
    child.unref()
  }

  if (!child.pid) {
    console.error(`✗ ${target.name} 启动失败`)
    return false
  }
  writeFileSync(target.pidFile, `${child.pid}\n`)

  if (options.foreground) {
    const shutdown = signal => {
      killTree(child.pid)
      rmSync(target.pidFile, { force: true })
      process.exit(signal === 'SIGINT' ? 130 : 143)
    }
    process.once('SIGINT', () => shutdown('SIGINT'))
    process.once('SIGTERM', () => shutdown('SIGTERM'))
    child.once('exit', code => {
      rmSync(target.pidFile, { force: true })
      process.exit(code ?? 0)
    })
    return true
  }

  console.log(`⏳ 等待 ${target.name} 就绪（PID ${child.pid}，日志 ${target.logFile}）…`)
  if (await waitForReady(target.readyUrl)) {
    console.log(`✓ ${target.name} 已就绪：http://localhost:${target.port}`)
    return true
  }
  console.error(`✗ ${target.name} 启动超时，请查看 ${activeLogFile}`)
  return false
}

function resolveTargets(name) {
  if (name === 'all' || !name) return [TARGETS.api, TARGETS.appx, TARGETS.admin, TARGETS.ops]
  const target = TARGETS[name]
  if (!target) {
    console.error(`未知目标: ${name}（可选 all|api|appx|admin|ops）`)
    process.exit(2)
  }
  return [target]
}

function printDevHelp() {
  console.log(`dev.mjs · API / APPX / 管理后台 / 运维后台 进程管理

用法:
  node scripts/dev/dev.mjs start   [all|api|appx|admin|ops] [--foreground] [--no-db] [--no-migrate] [--no-generate]
  node scripts/dev/dev.mjs stop    [all|api|appx|admin|ops]
  node scripts/dev/dev.mjs restart [all|api|appx|admin|ops] [...start flags]
  node scripts/dev/dev.mjs status  [all|api|appx|admin|ops]
  node scripts/dev/dev.mjs migrate
  node scripts/dev/dev.mjs kill-port <port> [label]

目标（只接受位置参数；不接受 --appx 这种写法）:
  all       API + APPX Web + 管理后台 + 运维后台（必须显式写 all 才会停止全部）
  api       后端 API（3005）
  appx      APPX Web（8088）+ 图鉴资源服务（5174）
  admin     管理后台网页（5081）
  ops       运维后台网页（5082）

唯一用法:
  npm run dev                      启动全部（内部等价于 start all）
  npm run dev:status               查看全部状态（只读，默认 all）
  npm run dev:restart -- appx      重启 APPX
  npm run dev:stop -- appx         只停 APPX
  npm run dev:stop -- api          只停 API
  npm run dev:stop -- all          停止全部（必须显式写 all）

注意:
  - npm 的参数分隔符是 --，之后只写目标：appx / api / admin / ops / all。
  - 参数缺失或拼错时不会执行，并会提示最接近的参数和所有支持项。
  - 不支持 --appx、--api 等开关式写法，也不支持停止全部时省略 all。

完整 npm 命令总览: npm run help
维护命令目录:       npm run help:check`)
}

const VALID_TARGETS = ['all', 'api', 'appx', 'admin', 'ops']
const OPTION_FLAGS = new Set(['--foreground', '--no-db', '--no-migrate', '--no-generate'])

function levenshtein(a, b) {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i])
  for (let j = 1; j <= b.length; j++) rows[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      rows[i][j] = Math.min(
        rows[i - 1][j] + 1,
        rows[i][j - 1] + 1,
        rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      )
    }
  }
  return rows[a.length][b.length]
}

function suggestTarget(raw) {
  const value = String(raw || '').replace(/^-+/, '').toLowerCase()
  if (!value) return null
  const prefix = VALID_TARGETS.find(target => target === value || target.startsWith(value) || value.startsWith(target))
  if (prefix) return prefix
  let best = null
  let bestDistance = Infinity
  for (const target of VALID_TARGETS) {
    const distance = levenshtein(value, target)
    if (distance < bestDistance) {
      bestDistance = distance
      best = target
    }
  }
  return bestDistance <= 2 ? best : null
}

function failTarget(command, raw) {
  if (raw) {
    console.error(`无效目标: ${raw}`)
    const suggested = suggestTarget(raw)
    if (suggested) console.error(`你是不是想输入: ${suggested}`)
  } else {
    console.error('缺少目标参数')
  }
  console.error('支持的参数: all | api | appx | admin | ops')
  console.error('用法:')
  console.error('  npm run dev:stop -- appx')
  console.error('  npm run dev:stop -- api')
  console.error('  npm run dev:stop -- all   # 停止全部必须显式写 all')
  console.error(`当前命令: ${command}；为避免误操作，参数不正确时不会执行任何操作。`)
  process.exit(2)
}

function parseArgs(argv) {
  const command = argv[0] || 'status'
  const args = argv.slice(1)

  if (command === 'kill-port') {
    const positional = args.filter(item => !item.startsWith('-'))
    return {
      command,
      targetName: positional[0] || 'all',
      rest: positional.slice(1),
      options: { foreground: false, noDb: false, noMigrate: false, noGenerate: false }
    }
  }

  if (!['start', 'stop', 'restart', 'status'].includes(command)) {
    const positional = args.filter(item => !item.startsWith('-'))
    return {
      command,
      targetName: positional[0] || 'all',
      rest: positional.slice(1),
      options: { foreground: false, noDb: false, noMigrate: false, noGenerate: false }
    }
  }

  const allowOptions = command === 'start' || command === 'restart'
  const unknownFlags = args.filter(item =>
    item.startsWith('-') && item !== '--' && !(allowOptions && OPTION_FLAGS.has(item))
  )
  if (unknownFlags.length > 0) {
    failTarget(command, unknownFlags[0])
  }

  const positional = args.filter(item => !item.startsWith('-'))
  if (positional.length > 1) {
    console.error(`多余参数: ${positional.slice(1).join(' ')}`)
    failTarget(command, positional[1])
  }

  const rawTarget = positional[0]
  if (!rawTarget) {
    if (command === 'status') {
      return {
        command,
        targetName: 'all',
        rest: [],
        options: { foreground: false, noDb: false, noMigrate: false, noGenerate: false }
      }
    }
    failTarget(command)
  }
  if (!VALID_TARGETS.includes(rawTarget)) {
    failTarget(command, rawTarget)
  }

  return {
    command,
    targetName: rawTarget,
    rest: positional.slice(1),
    options: {
      foreground: args.includes('--foreground'),
      noDb: args.includes('--no-db'),
      noMigrate: args.includes('--no-migrate'),
      noGenerate: args.includes('--no-generate')
    }
  }
}

async function main() {
  const rawArgs = process.argv.slice(2)
  if (rawArgs[0] === 'help' || rawArgs.includes('--help') || rawArgs.includes('-h')) {
    printDevHelp()
    return
  }
  const { command, targetName, rest, options } = parseArgs(rawArgs)

  if (command === 'kill-port') {
    const port = Number(targetName)
    if (!Number.isInteger(port) || port <= 0) {
      console.error('用法: node scripts/dev/dev.mjs kill-port <port> [label]')
      process.exit(2)
    }
    const label = rest[0] || '服务'
    const target = {
      key: 'port',
      name: label,
      port,
      pidFile: join(LOGS_DIR, `port-${port}.pid`)
    }
    process.exit((await stopTarget(target)) ? 0 : 1)
  }

  if (command === 'migrate') {
    const ok = runPrismaGenerate() && runMigrations()
    process.exit(ok ? 0 : 1)
  }

  if (command === 'status') {
    const showAll = targetName === 'all' || !targetName
    if (showAll) {
      const db = databaseTarget()
      const dbOpen = await isPortOpen(db.port, db.host)
      console.log(`数据库: ${db.host}:${db.port} ${dbOpen ? '监听中' : '未监听'}`)
    }
    for (const target of resolveTargets(targetName)) {
      const pid = readPid(target.pidFile)
      const ports = targetPorts(target)
      const listeners = targetListeners(target)
      const open = await anyPortOpen(ports)
      const health = open && target.readyUrl && (await httpOk(target.readyUrl))
      const portDetail = target.extraPorts
        ? `端口 ${target.port} · 资源 ${target.extraPorts.join(',')}`
        : `端口 ${target.port}`
      console.log(
        `${target.name}: ${portDetail} (http://localhost:${target.port}) ${open ? '监听中' : '未监听'}` +
          `${health ? ' | HTTP 200' : ''}` +
          ` | pid 文件 ${pid ?? '-'} | 监听 PID ${listeners.length ? listeners.join(',') : '-'}`
      )
    }
    return
  }

  if (command === 'stop') {
    let ok = true
    for (const target of resolveTargets(targetName)) {
      ok = (await stopTarget(target)) && ok
    }
    process.exit(ok ? 0 : 1)
  }

  if (command === 'restart') {
    for (const target of resolveTargets(targetName)) {
      if (!(await stopTarget(target))) process.exit(1)
    }
    for (const target of resolveTargets(targetName)) {
      if (!(await startTarget(target, options))) process.exit(1)
    }
    return
  }

  if (command === 'start') {
    let ok = true
    for (const target of resolveTargets(targetName)) {
      ok = (await startTarget(target, options)) && ok
      if (!ok) break
    }
    if (!options.foreground) process.exit(ok ? 0 : 1)
    return
  }

  console.error(`未知命令: ${command}（可选 start|stop|restart|status|migrate|kill-port|help）`)
  process.exit(2)
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
