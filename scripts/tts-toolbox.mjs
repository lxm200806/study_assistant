#!/usr/bin/env node
/**
 * TTS 一键工具箱：启动/停止 sidecar、补全单词/例句、重建 manifest、发布资产。
 *
 * 双击仓库根目录的 tts.bat，或运行：
 *   npm run tts:menu
 *   node scripts/tts-toolbox.mjs menu
 *
 * 非交互命令：
 *   node scripts/tts-toolbox.mjs start|stop|restart|status [--port 8020]
 *   node scripts/tts-toolbox.mjs words|examples|all [--limit N] [--force]
 *   node scripts/tts-toolbox.mjs manifest
 *   node scripts/tts-toolbox.mjs publish [--dry-run|--docker <c>|--rsync <dest>]
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import readline from 'node:readline/promises'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SERVER_DIR = path.join(REPO_ROOT, 'server')
const TTS_DIR = path.join(REPO_ROOT, 'tts-service')
const LOG_DIR = path.join(REPO_ROOT, 'logs')
const LOG_FILE = path.join(LOG_DIR, 'tts-server.log')
const PID_FILE = path.join(LOG_DIR, 'tts-server.pid')
const DEFAULT_PORT = Number(process.env.TTS_PORT) || 8020
const IS_WIN = process.platform === 'win32'

const USAGE = `
TTS 一键工具箱

用法：
  node scripts/tts-toolbox.mjs menu        交互菜单（默认）
  node scripts/tts-toolbox.mjs start       启动 sidecar（后台，日志 logs/tts-server.log）
  node scripts/tts-toolbox.mjs stop        停止 sidecar
  node scripts/tts-toolbox.mjs restart     重启 sidecar
  node scripts/tts-toolbox.mjs status      状态 + 资产统计
  node scripts/tts-toolbox.mjs words       补全缺失单词
  node scripts/tts-toolbox.mjs examples    补全缺失例句
  node scripts/tts-toolbox.mjs all         补全单词 + 例句
  node scripts/tts-toolbox.mjs manifest    只重建 manifest（不需要 sidecar）
  node scripts/tts-toolbox.mjs publish     发布资产（透传 publish:audio 参数）

通用选项：
  --port <n>       sidecar 端口，默认 8020 或 TTS_PORT
  --limit <n>      每种内容本次最多生成 n 条（words/examples/all）
  --force          重新生成已有音频（words/examples/all）

示例：
  node scripts/tts-toolbox.mjs words --limit 200
  node scripts/tts-toolbox.mjs examples --limit 500
  node scripts/tts-toolbox.mjs publish --dry-run
  node scripts/tts-toolbox.mjs publish --docker prod-study-assistant-api
`

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function parseArgs(argv) {
  const options = {
    command: 'menu',
    port: DEFAULT_PORT,
    limit: undefined,
    force: false,
    profile: undefined,
    publishArgs: []
  }

  if (argv.length && !argv[0].startsWith('--')) {
    options.command = argv[0]
    argv = argv.slice(1)
  }

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const next = () => {
      const value = argv[index + 1]
      if (!value || value.startsWith('--')) throw new Error(`缺少参数值：${arg}`)
      index += 1
      return value
    }
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE.trim())
      process.exit(0)
    }
    // publish passes everything except --port straight through to publish:audio.
    if (options.command === 'publish') {
      if (arg === '--port') options.port = Number(next())
      else options.publishArgs.push(arg)
      continue
    }
    if (arg === '--port') {
      options.port = Number(next())
    } else if (arg === '--limit') {
      const value = Number(next())
      if (!Number.isInteger(value) || value <= 0) throw new Error(`非法 --limit：${value}`)
      options.limit = value
    } else if (arg === '--force') {
      options.force = true
    } else if (arg === '--profile') {
      options.profile = next()
    } else {
      throw new Error(`未知参数：${arg}`)
    }
  }

  if (!Number.isInteger(options.port) || options.port <= 0 || options.port > 65535) {
    throw new Error(`非法端口：${options.port}`)
  }
  return options
}

async function health(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(1500)
    })
    if (!response.ok) return null
    return await response.json()
  } catch {
    return null
  }
}

function venvPython() {
  const candidate = IS_WIN
    ? path.join(TTS_DIR, '.venv', 'Scripts', 'python.exe')
    : path.join(TTS_DIR, '.venv', 'bin', 'python')
  if (fs.existsSync(candidate)) return candidate
  console.error(
    `找不到 Python venv：${candidate}\n` +
      '先初始化 sidecar 环境：\n' +
      '  cd tts-service\n' +
      (IS_WIN
        ? '  python -m venv .venv\n' +
          '  .venv\\Scripts\\pip install -r requirements-base.txt -r requirements-kokoro.txt\n' +
          '  .venv\\Scripts\\python -m spacy download en_core_web_sm'
        : '  python -m venv .venv\n' +
          '  .venv/bin/pip install -r requirements-base.txt -r requirements-kokoro.txt\n' +
          '  .venv/bin/python -m spacy download en_core_web_sm')
  )
  return null
}

function readPid() {
  try {
    const pid = Number(fs.readFileSync(PID_FILE, 'utf8').trim())
    return Number.isInteger(pid) && pid > 0 ? pid : null
  } catch {
    return null
  }
}

function writePid(pid) {
  fs.mkdirSync(LOG_DIR, { recursive: true })
  fs.writeFileSync(PID_FILE, `${pid}\n`)
}

function removePid() {
  try {
    fs.unlinkSync(PID_FILE)
  } catch {
    // ignore
  }
}

function findPidByPort(port) {
  if (IS_WIN) {
    const result = spawnSync('netstat', ['-ano'], { encoding: 'utf8' })
    const output = result.stdout || ''
    const match = output.match(
      new RegExp(`:${port}\\s+\\S+\\s+LISTENING\\s+(\\d+)`, 'i')
    )
    return match ? Number(match[1]) : null
  }
  const result = spawnSync('lsof', ['-ti', `tcp:${port}`], { encoding: 'utf8' })
  const pid = Number((result.stdout || '').trim().split(/\s+/)[0])
  return Number.isFinite(pid) && pid > 0 ? pid : null
}

function killTree(pid) {
  if (!pid) return false
  if (IS_WIN) {
    const result = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      encoding: 'utf8'
    })
    return result.status === 0
  }
  try {
    process.kill(-pid, 'SIGTERM')
    return true
  } catch {
    try {
      process.kill(pid, 'SIGTERM')
      return true
    } catch {
      return false
    }
  }
}

function printLogTail(lines = 20) {
  try {
    const content = fs.readFileSync(LOG_FILE, 'utf8').trimEnd().split(/\r?\n/)
    console.error(content.slice(-lines).join('\n'))
  } catch {
    console.error(`（日志文件不存在：${LOG_FILE}）`)
  }
}

async function startServer(port) {
  const existing = await health(port)
  if (existing) {
    console.log(
      `TTS Server 已在运行：http://127.0.0.1:${port}（backend=${existing.backend}, loaded=${existing.loaded}）`
    )
    return true
  }

  const python = venvPython()
  if (!python) return false

  const occupied = findPidByPort(port)
  if (occupied) {
    console.warn(`端口 ${port} 已被 PID ${occupied} 占用，但 /health 不响应。`)
    console.warn('如果是残留的 sidecar，可先执行 stop；否则换一个 --port。')
    return false
  }

  fs.mkdirSync(LOG_DIR, { recursive: true })
  const logFd = fs.openSync(LOG_FILE, 'a')
  console.log(`启动 TTS Server：http://127.0.0.1:${port}`)
  console.log(`日志：${LOG_FILE}`)

  const child = spawn(
    python,
    ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(port)],
    {
      cwd: TTS_DIR,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', logFd, logFd],
      env: process.env
    }
  )
  child.unref()
  try {
    fs.closeSync(logFd)
  } catch {
    // ignore
  }

  if (child.pid) writePid(child.pid)

  for (let attempt = 0; attempt < 60; attempt += 1) {
    const state = await health(port)
    if (state) {
      console.log(
        `已启动：backend=${state.backend}, model=${state.model}, loaded=${state.loaded}`
      )
      return true
    }
    await sleep(500)
  }

  console.error('启动超时（30 秒内 /health 未响应）。日志尾部：')
  printLogTail(30)
  return false
}

async function stopServer(port) {
  const state = await health(port)
  const pids = new Set()
  const filePid = readPid()
  const portPid = findPidByPort(port)

  if (portPid) pids.add(portPid)
  if (filePid && (state || portPid)) pids.add(filePid)

  if (!pids.size) {
    console.log(`没有检测到运行中的 TTS Server（端口 ${port}）。`)
    removePid()
    return true
  }

  console.log(`停止 TTS Server（端口 ${port}）：PID ${[...pids].join(', ')}`)
  for (const pid of pids) killTree(pid)
  removePid()

  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (!(await health(port)) && !findPidByPort(port)) {
      console.log('已停止。')
      return true
    }
    await sleep(250)
  }
  console.warn('端口仍未释放，请检查进程或手动结束。')
  return false
}

function listProfiles() {
  const root = path.join(SERVER_DIR, 'data', 'audio')
  if (!fs.existsSync(root)) return []
  const profiles = []
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const manifestPath = path.join(root, entry.name, 'manifest.json')
    if (!fs.existsSync(manifestPath)) continue
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
      profiles.push({
        id: entry.name,
        dir: path.join(root, entry.name),
        manifest
      })
    } catch {
      profiles.push({ id: entry.name, dir: path.join(root, entry.name), manifest: null })
    }
  }
  return profiles
}

function countMp3(dir) {
  if (!fs.existsSync(dir)) return 0
  let count = 0
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) count += countMp3(path.join(dir, entry.name))
    else if (entry.name.toLowerCase().endsWith('.mp3')) count += 1
  }
  return count
}

async function statusServer(port) {
  const state = await health(port)
  if (state) {
    console.log(
      `TTS Server：运行中 @ http://127.0.0.1:${port}（backend=${state.backend}, model=${state.model}, loaded=${state.loaded}）`
    )
  } else {
    console.log(`TTS Server：未运行 @ http://127.0.0.1:${port}`)
  }
  console.log(`日志：${LOG_FILE}`)

  const profiles = listProfiles()
  if (!profiles.length) {
    console.log('资产库：还没有音色包（server/data/audio）。')
    return
  }
  for (const profile of profiles) {
    const manifest = profile.manifest
    const counts = manifest?.counts || {}
    const words = counts.words || {}
    const examples = counts.examples || {}
    const files = countMp3(profile.dir)
    console.log(
      `资产 ${profile.id}: words ${words.present ?? '?'}/${words.total ?? '?'}, ` +
        `examples ${examples.present ?? '?'}/${examples.total ?? '?'}, 磁盘 ${files} 个 mp3`
    )
    if (manifest) {
      const manifestFiles = new Set()
      for (const entry of Object.values(manifest.words || {})) {
        if (entry?.file) manifestFiles.add(entry.file)
      }
      for (const entry of Object.values(manifest.examples || {})) {
        if (entry?.file) manifestFiles.add(entry.file)
      }
      if (files > manifestFiles.size) {
        console.log(
          `  提示：目录比 manifest 多 ${files - manifestFiles.size} 个文件，manifest 可能过期。` +
            '生成结束后会自动更新，或运行「重建 manifest」。'
        )
      }
    }
  }
}

function npmInvocation(args) {
  if (!IS_WIN) return { command: 'npm', args, shell: false }
  // Node 22+ warns (DEP0190) when shell:true receives args. Prefer running the
  // npm CLI through the same node.exe; fall back to npm.cmd only if missing.
  const cli = path.join(
    path.dirname(process.execPath),
    'node_modules',
    'npm',
    'bin',
    'npm-cli.js'
  )
  if (fs.existsSync(cli)) {
    return { command: process.execPath, args: [cli, ...args], shell: false }
  }
  return { command: 'npm.cmd', args, shell: true }
}

function runNpm(args, options = {}) {
  console.log(`\n> npm ${args.join(' ')}`)
  const invocation = npmInvocation(args)
  const result = spawnSync(invocation.command, invocation.args, {
    cwd: options.cwd || SERVER_DIR,
    stdio: 'inherit',
    shell: invocation.shell,
    env: { ...process.env, ...(options.env || {}) }
  })
  if (result.error) {
    console.error(`执行失败：${result.error.message}`)
    return false
  }
  if (result.status !== 0) {
    console.error(`命令退出码：${result.status}`)
    return false
  }
  return true
}

async function ensureSidecar(port, rl) {
  if (await health(port)) return true
  if (rl) {
    const answer = (await rl.question('TTS Server 未运行，先启动？(Y/n) ')).trim()
    if (/^n/i.test(answer)) return false
  } else {
    console.log('TTS Server 未运行，先启动。')
  }
  return startServer(port)
}

async function generate(kind, options, rl) {
  if (kind === 'manifest') {
    runNpm(['run', 'tts:assets', '--', '--manifest-only'])
    return
  }

  if (!(await ensureSidecar(options.port, rl))) return
  let limit = options.limit
  if (rl && limit === undefined) {
    const hint =
      kind === 'examples' || kind === 'all'
        ? '（例句很多，可先输入 500）'
        : ''
    const raw = (await rl.question(`本次最多生成多少条？回车=全部${hint}: `)).trim()
    if (raw) {
      const value = Number(raw)
      if (!Number.isInteger(value) || value <= 0) {
        console.log('已取消：limit 需要正整数。')
        return
      }
      limit = value
    }
  }

  const args = ['run', 'tts:assets', '--', '--kind', kind]
  if (limit) args.push('--limit', String(limit))
  if (options.force) args.push('--force')
  if (options.profile) args.push('--profile', options.profile)
  runNpm(args, {
    env: { TTS_SERVICE_URL: `http://127.0.0.1:${options.port}` }
  })
}

function publish(args) {
  runNpm(['run', 'publish:audio', '--', ...args], { cwd: REPO_ROOT })
}

async function publishMenu(rl) {
  console.log(
    '\n发布音频资产（生成未结束或 manifest 过期会被拒绝）：\n' +
      '  1) 只打包\n' +
      '  2) dry-run 校验\n' +
      '  3) docker cp 到容器\n' +
      '  4) rsync 到目录/服务器\n' +
      '  0) 返回'
  )
  const choice = (await rl.question('请选择 [0-4]: ')).trim()
  if (choice === '0') return
  if (choice === '1') {
    publish([])
    return
  }
  if (choice === '2') {
    publish(['--dry-run'])
    return
  }
  if (choice === '3') {
    const container = (await rl.question('容器名（例如 prod-study-assistant-api）: ')).trim()
    if (!container) return console.log('已取消：容器名为空。')
    publish(['--docker', container])
    return
  }
  if (choice === '4') {
    const dest = (await rl.question('目标目录或 user@host:/path: ')).trim()
    if (!dest) return console.log('已取消：目标为空。')
    publish(['--rsync', dest])
    return
  }
  console.log('无效选择。')
}

function printMenu(port) {
  console.log(
    '\n===== 知语 TTS 工具箱 =====\n' +
      `端口：${port}\n` +
      '  1) 启动 TTS Server\n' +
      '  2) 停止 TTS Server\n' +
      '  3) 重启 TTS Server\n' +
      '  4) 状态 / 资产统计\n' +
      '  5) 补全缺失单词\n' +
      '  6) 补全缺失例句\n' +
      '  7) 补全单词 + 例句\n' +
      '  8) 重建 manifest（不生成）\n' +
      '  9) 发布音频资产\n' +
      '  0) 退出'
  )
}

async function menu(port) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    while (true) {
      printMenu(port)
      const choice = (await rl.question('请选择 [0-9]: ')).trim()
      if (choice === '0') return
      try {
        if (choice === '1') await startServer(port)
        else if (choice === '2') await stopServer(port)
        else if (choice === '3') {
          await stopServer(port)
          await startServer(port)
        } else if (choice === '4') await statusServer(port)
        else if (choice === '5') {
          await generate('words', { port, force: false }, rl)
        } else if (choice === '6') {
          await generate('examples', { port, force: false }, rl)
        } else if (choice === '7') {
          await generate('all', { port, force: false }, rl)
        } else if (choice === '8') {
          await generate('manifest', { port, force: false }, rl)
        } else if (choice === '9') {
          await publishMenu(rl)
        } else {
          console.log('无效选择。')
        }
      } catch (error) {
        console.error(`操作失败：${error.message}`)
      }
    }
  } finally {
    rl.close()
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  switch (options.command) {
    case 'menu':
      await menu(options.port)
      break
    case 'start':
      if (!(await startServer(options.port))) process.exitCode = 1
      break
    case 'stop':
      if (!(await stopServer(options.port))) process.exitCode = 1
      break
    case 'restart':
      await stopServer(options.port)
      if (!(await startServer(options.port))) process.exitCode = 1
      break
    case 'status':
      await statusServer(options.port)
      break
    case 'words':
    case 'examples':
    case 'all':
      await generate(options.command, options, null)
      break
    case 'manifest':
      await generate('manifest', options, null)
      break
    case 'publish':
      publish(options.publishArgs)
      break
    default:
      console.error(`未知命令：${options.command}\n`)
      console.log(USAGE.trim())
      process.exitCode = 1
  }
}

main().catch(error => {
  console.error(`[tts-toolbox] ${error.message}`)
  process.exitCode = 1
})
