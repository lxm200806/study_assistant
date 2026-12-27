/**
 * 发布服务号自定义菜单（覆盖公众号当前菜单）。
 *
 * 用法（仓库根目录）:
 *   npm run wechat:oa-menu                          # 发布当前菜单
 *   npm run wechat:oa-menu -- --dry-run             # 只打印菜单 JSON，不调用微信接口
 *   npm run wechat:oa-menu -- --with-miniprogram    # 小程序发布并与公众号关联后，增加「打开小程序」
 *
 * 需要环境变量: WECHAT_OA_APPID（或 WECHAT_PAY_APPID）、WECHAT_OA_SECRET。
 * 公众号后台「设置与开发 → 基本配置 → IP 白名单」需包含本机公网 IP。
 */
import 'dotenv/config'
import { buildWechatOaMenu } from '../src/services/wechat-oa-menu'
import { publishWechatOaMenu, WechatOaError } from '../src/services/wechat-oa.service'

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const dryRun = args.includes('--dry-run')
  const includeMiniProgram = args.includes('--with-miniprogram')
  const menu = buildWechatOaMenu({ includeMiniProgram })
  console.log(JSON.stringify(menu, null, 2))
  if (dryRun) {
    console.log('\n[dry-run] 未调用微信接口。')
    return
  }
  await publishWechatOaMenu(menu)
  console.log('\n✓ 服务号菜单已发布（重新进入公众号会话即可看到；如未更新可稍等几分钟）。')
}

main().catch((error: unknown) => {
  if (error instanceof WechatOaError) {
    console.error(`✗ 菜单发布失败：${error.message}（${error.code}）`)
  } else {
    console.error('✗ 菜单发布失败：', error instanceof Error ? error.message : error)
  }
  process.exitCode = 1
})
