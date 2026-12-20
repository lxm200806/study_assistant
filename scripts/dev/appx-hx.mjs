#!/usr/bin/env node
/**
 * APPX 分支的 HBuilderX CLI 包装。
 *
 * HBuilderX 5.33 的 CLI 需要主程序已启动；本脚本只负责把 appx 相对路径变成绝对路径，
 * 不修改 HBuilderX 配置。CI 没有 HBuilderX 时请跳过 appx 编译任务。
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const cliPath = process.env.HBUILDERX_CLI || 'D:\\tool\\HBuilderX\\HBuilderX\\cli.exe'
const args = process.argv.slice(2)

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--project' && args[i + 1] && !path.isAbsolute(args[i + 1])) {
    args[i + 1] = path.resolve(repoRoot, args[i + 1])
  }
}

let assetServer = null
const isWebLaunch = args[0] === 'launch' && args[1] === 'web'
if (isWebLaunch) {
  assetServer = spawn(process.execPath, [path.join(repoRoot, 'scripts', 'dev', 'appx-assets.mjs')], {
    cwd: repoRoot,
    stdio: 'inherit',
    windowsHide: false
  })
  assetServer.on('error', error => {
    console.error('[appx] 图鉴资源服务启动失败，图片将降级为占位符')
    console.error(error.message)
  })
}

function stopAssetServer() {
  if (assetServer && !assetServer.killed) {
    try {
      assetServer.kill()
    } catch {
      // ignore
    }
  }
}

process.on('SIGINT', () => {
  stopAssetServer()
  process.exit(0)
})
process.on('SIGTERM', () => {
  stopAssetServer()
  process.exit(0)
})

const child = spawn(cliPath, args, {
  cwd: repoRoot,
  stdio: 'inherit',
  windowsHide: false
})

child.on('error', error => {
  stopAssetServer()
  console.error(`[appx] 无法启动 HBuilderX CLI: ${cliPath}`)
  console.error(error.message)
  console.error('设置 HBUILDERX_CLI 指向 cli.exe，并先执行 cli.exe open 启动 HBuilderX。')
  process.exit(1)
})

child.on('exit', code => {
  stopAssetServer()
  process.exit(code == null ? 1 : code)
})
