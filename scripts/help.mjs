#!/usr/bin/env node
/**
 * 命令总览 / 维护检查。
 *
 * 用法:
 *   npm run help                  # 当前开发命令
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

const CATALOG = [
  {
    title: '日常开发（API + APPX Web + 管理后台 + 运维后台）',
    entries: [
      ['dev', '一键启动：DB 检查 + Prisma + API 3005 + APPX Web 8088 + 管理后台 5081 + 运维后台 5082', ACTIVE],
      ['dev:status', '查看数据库、API、APPX Web、图鉴资源、管理后台、运维后台状态', ACTIVE],
      ['dev:api', '只启动后端 API（前台）', ACTIVE],
      ['dev:appx', '只启动 APPX Web（前台，走 dev.mjs 管理）', ACTIVE],
      ['dev:admin', '启动后台管理网页（5081，代理到 API 3005）', ACTIVE],
      ['dev:ops', '启动运维后台网页（5082，代理到 API 3005）', ACTIVE],
      ['build:admin', '构建客户端后台静态页（admin/dist，供发布镜像）', ACTIVE],
      ['dev:stop', '停止指定目标；必须显式写 appx/api/admin/ops/all，例如 npm run dev:stop -- appx', ACTIVE],
      ['dev:restart', '重启指定目标；必须显式写 appx/api/admin/ops/all，例如 npm run dev:restart -- appx', ACTIVE]
    ]
  },
  {
    title: 'APPX（uni-app x / HBuilderX）',
    entries: [
      ['appx:web', 'HBuilderX 启动 APPX Web 开发服务器（8088）', ACTIVE],
      ['appx:compile:web', '编译校验 APPX Web', ACTIVE],
      ['appx:compile:mp-weixin', '编译 APPX 微信小程序', ACTIVE],
      ['appx:test', 'APPX 单元测试', ACTIVE],
      ['appx:e2e', 'APPX Playwright E2E', ACTIVE],
      ['appx:assets', 'APPX 图鉴资源处理/服务', ACTIVE],
      ['lint:appx', 'APPX 平台边界 ESLint（页面/组件等不得直接访问 window/fetch/uni.getSystemInfoSync）', ACTIVE]
    ]
  },
  {
    title: '后端与质量',
    entries: [
      ['test', '后端单元测试', ACTIVE],
      ['test:db', '后端单元 + 数据库集成测试（临时 schema）', ACTIVE],
      ['test:vocabulary', '词汇多义项/专有名词展示审计（改词书后必跑）', ACTIVE],
      ['content:normalize-senses', '把旧 senseKey 残留收编回默认义项（默认 dry-run，-- --apply 执行）', ACTIVE],
      ['lint:server', '后端 ESLint（零警告）', ACTIVE],
      ['gen:api', '导出 OpenAPI 并生成 appx/types/api-generated.ts', ACTIVE],
      ['openapi:check', '检查 Express 已挂载路由与 OpenAPI 注册是否同步（白名单之外的新路由会失败）', ACTIVE],
      ['wechat:oa-menu', '发布服务号自定义菜单（-- --dry-run 预览；-- --with-miniprogram 增加小程序入口）', ACTIVE],
      ['vst:bot', 'VST 学生种子测试机器人（K12 + 剑桥路线；-- --runs 3 -- --order textbook 对比排序）', ACTIVE],
      ['vst:calibrate', '用库内真实 VST 会话校验排序单调性、模型校准与重测稳定性（-- --json 导出明细）', ACTIVE]
    ]
  },
  {
    title: '音频 / 静态资源',
    entries: [
      ['atlas:index', '重建图鉴索引', ACTIVE]
    ]
  },
  {
    title: '帮助',
    entries: [
      ['help', '显示本命令总览', ACTIVE],
      ['help:check', '检查 package.json 与本命令目录是否同步', ACTIVE]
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

function print() {
  console.log('知语 · 命令总览\n')
  for (const group of CATALOG) {
    console.log(`${group.title}`)
    for (const [name, description] of group.entries) {
      console.log(`  npm run ${name.padEnd(24)} ${description}`)
    }
    console.log('')
  }

  console.log('底层进程管理器（需要更精细控制时使用）')
  console.log('  node scripts/dev/dev.mjs start|stop|restart|status [all|api|appx|admin|ops]')
  console.log('  node scripts/dev/dev.mjs migrate           # prisma generate + migrate deploy')
  console.log('  node scripts/dev/dev.mjs kill-port <端口> [名称]')
  console.log('')
  console.log('维护：新增或删除 npm script 后，同步更新 scripts/help.mjs 并运行 npm run help:check。')
}

const args = process.argv.slice(2)
if (args.includes('--check')) {
  process.exit(check() ? 0 : 1)
}
print()
