#!/usr/bin/env node
/**
 * 命令总览 / 维护检查。
 *
 * 用法:
 *   npm run help                  # 只看当前开发需要的命令
 *   npm run help -- --all         # 连旧版/CI 命令一起看
 *   npm run help -- --legacy      # 只看旧版/CI 命令
 *   npm run help:check            # 检查 package.json 与命令目录是否同步
 *
 * 维护约定：新增/删除 package.json script 时同步修改本文件的 CATALOG；
 * `npm run help:check` 会在本地（以及可选的 CI）发现遗漏。
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const scripts = pkg.scripts || {}

const ACTIVE = 'active'
const LEGACY = 'legacy'

const CATALOG = [
  {
    title: '日常开发（API + APPX Web）',
    entries: [
      ['dev', '一键启动：DB 检查 + Prisma + API 3005 + APPX Web 5273', ACTIVE],
      ['dev:status', '查看数据库、API、APPX Web、图鉴资源状态', ACTIVE],
      ['dev:api', '只启动后端 API（前台）', ACTIVE],
      ['dev:appx', '只启动 APPX Web（前台，走 dev.mjs 管理）', ACTIVE],
      ['dev:stop', '停止指定目标；必须显式写 appx/api/all，例如 npm run dev:stop -- appx', ACTIVE],
      ['dev:restart', '重启指定目标；必须显式写 appx/api/all，例如 npm run dev:restart -- appx', ACTIVE]
    ]
  },
  {
    title: 'APPX（uni-app x / HBuilderX）',
    entries: [
      ['appx:web', 'HBuilderX 启动 APPX Web 开发服务器（5273）', ACTIVE],
      ['appx:compile:web', '编译校验 APPX Web', ACTIVE],
      ['appx:compile:mp-weixin', '编译 APPX 微信小程序', ACTIVE],
      ['appx:test', 'APPX 单元测试', ACTIVE],
      ['appx:e2e', 'APPX Playwright E2E', ACTIVE],
      ['appx:assets', 'APPX 图鉴资源处理/服务', ACTIVE]
    ]
  },
  {
    title: '后端与质量',
    entries: [
      ['test', '后端单元测试', ACTIVE],
      ['test:db', '后端单元 + 数据库集成测试（临时 schema）', ACTIVE],
      ['test:vocabulary', '词汇多义项/专有名词展示审计（改词书后必跑）', ACTIVE],
      ['content:normalize-senses', '把旧 senseKey 残留收编回默认义项（默认 dry-run，-- --apply 执行）', ACTIVE],
      ['lint:server', '后端 ESLint（零警告）', ACTIVE]
    ]
  },
  {
    title: '音频 / TTS / 静态资源',
    entries: [
      ['tts:menu', '本地 TTS 工具箱菜单', ACTIVE],
      ['tts:server', '启动本地 TTS sidecar（可选）', ACTIVE],
      ['tts:server:status', '查看 TTS sidecar 状态', ACTIVE],
      ['tts:server:stop', '停止 TTS sidecar', ACTIVE],
      ['publish:audio', '校验并发布预渲染音频资产', ACTIVE],
      ['atlas:index', '重建图鉴索引', ACTIVE],
      ['compress:atlas', '压缩图鉴资源', ACTIVE],
      ['compress:audio', '压缩音频资源', ACTIVE]
    ]
  },
  {
    title: '帮助',
    entries: [
      ['help', '显示本命令总览', ACTIVE],
      ['help:check', '检查 package.json 与本命令目录是否同步', ACTIVE]
    ]
  },
  {
    title: '旧版 H5 / CI 历史命令（已放弃，默认隐藏）',
    entries: [
      ['typecheck', '旧版 src 前端类型检查（CI 仍使用）', LEGACY],
      ['lint', '旧版 src 前端 ESLint（CI 仍使用）', LEGACY],
      ['test:frontend', '旧版 src 前端 Vitest（CI 仍使用）', LEGACY],
      ['test:frontend:watch', '旧版 src 前端 Vitest watch', LEGACY],
      ['test:e2e', '旧版 H5 Playwright smoke（CI 仍使用）', LEGACY],
      ['gen:api', '生成旧版 src/types/api-generated.ts（CI 校验）', LEGACY],
      ['build:h5', '旧版 H5 构建（CI 仍使用）', LEGACY],
      ['build:mp-weixin', '旧版微信小程序构建（CI 仍使用）', LEGACY],
      ['check:mp-size', '旧版小程序体积门禁', LEGACY],
      ['build:app', '旧版 App 构建', LEGACY],
      ['build:app:lan', '旧版 App 局域网构建', LEGACY],
      ['fix:native', '旧版原生依赖修复脚本', LEGACY]
    ]
  }
]

function flatEntries() {
  return CATALOG.flatMap(group => group.entries.map(entry => ({ group: group.title, ...entryToObject(entry) })))
}

function entryToObject([name, description, status]) {
  return { name, description, status }
}

function check() {
  const catalogued = new Map(flatEntries().map(entry => [entry.name, entry]))
  const errors = []

  for (const name of Object.keys(scripts)) {
    if (!catalogued.has(name)) errors.push(`未登记: ${name}`)
  }
  for (const [name, entry] of catalogued) {
    if (!(name in scripts)) errors.push(`已登记但 package.json 不存在: ${name}（${entry.group}）`)
  }

  if (errors.length === 0) {
    console.log(`✓ 命令目录与 package.json 同步（${catalogued.size} 个命令）`)
    return true
  }
  console.error('✗ 命令目录与 package.json 不一致：')
  for (const error of errors) console.error(`  - ${error}`)
  console.error('\n请同步修改 scripts/help.mjs 的 CATALOG 与 package.json。')
  return false
}

function print(mode) {
  const showLegacy = mode === 'all' || mode === 'legacy'
  const onlyLegacy = mode === 'legacy'

  console.log('知语 · 命令总览\n')
  for (const group of CATALOG) {
    const isLegacyGroup = group.entries.every(entry => entry[2] === LEGACY)
    if (!showLegacy && isLegacyGroup) continue
    if (onlyLegacy && !isLegacyGroup) continue

    console.log(`${group.title}`)
    for (const [name, description] of group.entries) {
      if (onlyLegacy && !isLegacyGroup) continue
      if (!showLegacy && isLegacyGroup) continue
      console.log(`  npm run ${name.padEnd(24)} ${description}`)
    }
    console.log('')
  }

  if (!onlyLegacy) {
    console.log('底层进程管理器（需要更精细控制时使用）')
    console.log('  node scripts/dev.mjs start|stop|restart|status [all|api|appx]')
    console.log('  node scripts/dev.mjs migrate           # prisma generate + migrate deploy')
    console.log('  node scripts/dev.mjs kill-port <端口> [名称]')
    console.log('')
    console.log('提示：旧版 H5 命令默认隐藏；使用 npm run help -- --all 查看全部。')
    console.log('维护：新增或删除 npm script 后，同步更新 scripts/help.mjs 并运行 npm run help:check。')
  }
}

const args = process.argv.slice(2)
if (args.includes('--check')) {
  process.exit(check() ? 0 : 1)
}
const mode = args.includes('--all') ? 'all' : args.includes('--legacy') ? 'legacy' : 'default'
print(mode)
