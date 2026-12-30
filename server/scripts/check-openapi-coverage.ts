/**
 * OpenAPI 路由覆盖检查。
 *
 * 枚举 Express 实际挂载的 /api 路由（createApp 的路由栈），与 openapi.ts 注册的
 * 路径/方法对比：
 *   - 已挂载但未注册进 OpenAPI 的路由必须在 ALLOWLIST 中，否则失败；
 *   - OpenAPI 中登记但实际不存在的路由（幽灵路由）直接失败；
 *   - ALLOWLIST 中已登记或已不存在的条目会提示清理。
 *
 * 新增接口时优先在 server/src/validation/openapi.ts 注册 schema 与路径；
 * 如果暂时只上线路由，请把归一化后的 "METHOD /api/..." 加入 ALLOWLIST 并写明原因。
 *
 * 用法: npm run openapi:check   （加 -- --list 打印完整差异）
 */
import { openApiDocument } from '../src/validation/openapi'

// 导入 app 会触发 middleware/auth 的 assertAuthConfig()，这里只为路由枚举提供占位密钥。
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = 'openapi_route_coverage_check_placeholder_secret'
}

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { createApp } = require('../src/app') as { createApp: () => unknown }

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const

/** 已知但暂未注册进 OpenAPI 的已挂载路由（动态段写参数名即可，比较时会归一化成 {}）。 */
const ALLOWLIST: string[] = [
  // admin / ops 管理端（OpenAPI 暂未覆盖）
  'GET /api/admin/me',
  'GET /api/admin/dashboard',
  'GET /api/admin/entitlements',
  'GET /api/admin/ops',
  'GET /api/admin/orders',
  'GET /api/admin/orders/:id',
  'GET /api/admin/plans',
  'GET /api/admin/users',
  'GET /api/admin/users/:id',
  'GET /api/admin/users/:id/sessions',
  'PATCH /api/admin/plans/:id',
  'PATCH /api/admin/users/:id',
  'POST /api/admin/billing/orders/:id/refund',
  'POST /api/admin/billing/refunds/:id/sync',
  'POST /api/admin/credits/grant',
  'POST /api/admin/entitlements/grant',
  'POST /api/admin/entitlements/revoke',
  'POST /api/admin/users/:id/zhidou',
  'POST /api/admin/users/:id/logout-all',
  'POST /api/admin/users/merge',
  'GET /api/admin/finance/reconciliation',
  'POST /api/admin/finance/wechat-bill/verify',
  'GET /api/admin/exports/orders',
  'GET /api/admin/exports/users',
  'GET /api/admin/exports/revenue',
  'GET /api/admin/content/overview',
  'GET /api/admin/content/books',
  'GET /api/admin/operations/permissions',
  'GET /api/admin/operations/subscriptions',
  'POST /api/admin/alerts/test',
  'GET /api/admin/feedback',
  'PATCH /api/admin/feedback/:id',
  'GET /api/ops/live',
  // 学习机器人控制通道（共享密钥 X-Bot-Token）与后台控制页
  'GET /api/admin/bot',
  'PUT /api/admin/bot/control',
  'GET /api/bot/control',
  'POST /api/bot/status',
  // 学员反馈与公开站点公告
  'POST /api/feedback',
  'GET /api/feedback/mine',
  'GET /api/public/site',
  // 容量探测：空 ACK，不进入学习接口契约
  'GET /api/ping',
  // auth 额外入口与微信支付回调
  'POST /api/auth/guest/phone',
  'POST /api/auth/sms/send',
  'POST /api/auth/username/check',
  'POST /api/auth/wechat',
  // 浏览器 OAuth 回调：302 跳转回 H5，不返回 JSON 契约
  'GET /api/auth/wechat/callback',
  'POST /api/billing/wechat/notify',
  'POST /api/billing/wechat/refund-notify',
  // 服务号消息与事件回调（微信服务器调用，XML 协议）
  'GET /api/wechat/oa/webhook',
  'POST /api/wechat/oa/webhook',
  // 管理后台服务号客服消息
  'GET /api/admin/wechat-oa/conversations',
  'GET /api/admin/wechat-oa/messages',
  'POST /api/admin/wechat-oa/reply',
  // stats / vocab / zhidou
  'GET /api/stats/history',
  'POST /api/stats/duration',
  'GET /api/vocab/enrichment/:word',
  'GET /api/vocab/maps/book/:code/page',
  'GET /api/vocab/maps/mine',
  'GET /api/zhidou',
  'GET /api/zhidou/ledger',
  // chinese 更新接口
  'PUT /api/chinese/courses/:id',
  'PUT /api/chinese/drafts/:id',
  'PUT /api/chinese/library/:id'
]

/** 把 /api/v1 别名折叠回 /api；参数段统一成 {}，忽略参数命名差异。 */
function normalizePath(rawPath: string): string {
  let path = rawPath.split('?')[0].trim()
  if (!path.startsWith('/')) path = `/${path}`
  path = path.replace(/^\/api\/v1(?=\/|$)/, '/api')
  const joined = path
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      if (segment.startsWith(':')) return '{}'
      if (segment.startsWith('{') && segment.endsWith('}')) return '{}'
      return segment.replace(/^:(.+)$/, '{}')
    })
    .join('/')
  return `/${joined}`
}

function joinPaths(prefix: string, path: string): string {
  const left = prefix.replace(/\/+$/, '')
  const right = path.trim()
  if (!right || right === '/') return left || '/'
  return `${left}/${right.replace(/^\/+/, '')}`
}

/** Express 4 的挂载层 regexp：/^\/api\/books\/?(?=\/|$)/i → /api/books */
function mountPathFromRegexp(regexp: RegExp | undefined): string {
  if (!regexp) return ''
  const match = regexp.source.match(/^\^((?:\\\/[\w.-]+)+)/)
  if (!match) return ''
  return match[1].replace(/\\\//g, '/')
}

function collectExpressRoutes(app: unknown): Set<string> {
  const out = new Set<string>()
  const walk = (stack: Array<Record<string, any>>, prefix: string) => {
    for (const layer of stack) {
      if (layer.route) {
        const routePath = layer.route.path
        if (typeof routePath !== 'string') continue
        const methods = Object.keys(layer.route.methods || {}).filter((method) => method !== '_all')
        for (const method of methods) {
          out.add(`${method.toUpperCase()} ${normalizePath(joinPaths(prefix, routePath))}`)
        }
      } else if (layer.name === 'router' && layer.handle?.stack) {
        const mount = mountPathFromRegexp(layer.regexp as RegExp | undefined)
        walk(layer.handle.stack, joinPaths(prefix, mount))
      }
    }
  }
  const router = (app as { _router?: { stack: Array<Record<string, any>> } })._router
  walk(router?.stack || [], '')
  return out
}

function collectSpecOperations(): Set<string> {
  const out = new Set<string>()
  const paths = (openApiDocument.paths || {}) as Record<string, Record<string, unknown>>
  for (const [path, item] of Object.entries(paths)) {
    for (const method of HTTP_METHODS) {
      if (item[method]) out.add(`${method.toUpperCase()} ${normalizePath(path)}`)
    }
  }
  return out
}

function main(): void {
  const showAll = process.argv.includes('--list')
  const expressRoutes = new Set(
    [...collectExpressRoutes(createApp())].filter((entry) => entry.includes(' /api/'))
  )
  const specOps = collectSpecOperations()
  const allowlisted = new Set(ALLOWLIST.map(normalizeAllowlistEntry))

  const undocumented = [...expressRoutes].filter((entry) => !specOps.has(entry)).sort()
  const newUndocumented = undocumented.filter((entry) => !allowlisted.has(entry))
  const staleAllowlist = ALLOWLIST.filter((entry) => {
    const normalized = normalizeAllowlistEntry(entry)
    return !expressRoutes.has(normalized) || specOps.has(normalized)
  })
  const ghostSpecOps = [...specOps].filter((entry) => !expressRoutes.has(entry)).sort()

  console.log(
    `OpenAPI 路由覆盖：已挂载 /api 路由 ${expressRoutes.size}，已登记操作 ${specOps.size}，` +
      `未登记 ${undocumented.length}（白名单 ${ALLOWLIST.length}）`
  )

  if (showAll && undocumented.length > 0) {
    console.log('\n未登记进 OpenAPI 的路由：')
    for (const entry of undocumented) console.log(`  ${entry}${allowlisted.has(entry) ? '  [白名单]' : ''}`)
  }

  const failures: string[] = []

  if (newUndocumented.length > 0) {
    failures.push(
      `新增了未登记进 OpenAPI 的路由（请补 openapi.ts，或显式加入 ALLOWLIST 并说明原因）：\n` +
        newUndocumented.map((entry) => `  - ${entry}`).join('\n')
    )
  }
  if (ghostSpecOps.length > 0) {
    failures.push(
      `OpenAPI 登记了实际不存在的路由（请删除或修正 openapi.ts）：\n` +
        ghostSpecOps.map((entry) => `  - ${entry}`).join('\n')
    )
  }

  if (staleAllowlist.length > 0) {
    console.warn(
      `\nALLOWLIST 可清理（已登记进 OpenAPI 或路由已不存在）：\n` +
        staleAllowlist.map((entry) => `  - ${entry}`).join('\n')
    )
  }

  if (failures.length > 0) {
    console.error(`\n✗ OpenAPI 路由覆盖检查失败：\n${failures.join('\n\n')}`)
    process.exitCode = 1
    return
  }

  console.log('✓ OpenAPI 路由覆盖检查通过')
}

function normalizeAllowlistEntry(entry: string): string {
  const [method, ...rest] = entry.trim().split(/\s+/)
  return `${method.toUpperCase()} ${normalizePath(rest.join(' '))}`
}

main()
